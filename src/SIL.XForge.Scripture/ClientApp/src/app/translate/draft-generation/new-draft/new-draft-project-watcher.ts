import { DestroyRef } from '@angular/core';
import { SFProjectProfile } from 'realtime-server/lib/esm/scriptureforge/models/sf-project';
import { firstValueFrom, Observable, Subject } from 'rxjs';
import { ErrorReportingService } from 'xforge-common/error-reporting.service';
import { quietTakeUntilDestroyed } from 'xforge-common/util/rxjs-util';
import { SFProjectProfileDoc } from '../../../core/models/sf-project-profile-doc';
import { SFProjectService } from '../../../core/sf-project.service';
import { isSFProjectSyncing } from '../../../sync/sync.component';
import { activeBuildStates } from '../draft-generation';
import { DraftGenerationService } from '../draft-generation.service';

/**
 * Why the draft wizard has to stop: an involved project started syncing, which can change the available books and
 * chapters, or a draft was started for the target project (e.g. by another user), and a project can only have one
 * build at a time.
 */
export type NewDraftLeaveReason = 'project_syncing' | 'draft_started';

/**
 * Watches the projects involved in a new draft for remote changes that end the draft wizard, and reports them on
 * `leave$`:
 *
 * - `draft_started`: the target project's `draftInProgress` flag turned on, or it was already on at construction and the
 *   server has an active build (see {@link initialCheck}). `leave$` then completes, so the sync that starting a draft
 *   causes is not reported too.
 * - `project_syncing`: the target or a source project started syncing after {@link armSyncWatch} was called.
 *
 * Nothing is reported while this user's own build request is in flight (see {@link setOwnBuildRequestInFlight}).
 */
export class NewDraftProjectWatcher {
  private readonly leaveReasons$ = new Subject<NewDraftLeaveReason>();
  readonly leave$: Observable<NewDraftLeaveReason> = this.leaveReasons$.asObservable();

  /**
   * Resolves once it is known whether a build was already active on construction, and any such build has been reported.
   * Wait for this before calling {@link armSyncWatch}, so that the build's syncs are not reported instead of the build.
   *
   * The server is asked because the `draftInProgress` flag can be left over from a build that never reported back. A
   * leftover flag does not hide a later draft start: once Serval confirms that no build is running, the backend turns
   * the flag off before turning it on for the new draft.
   */
  readonly initialCheck: Promise<void>;

  private syncWatchArmed = false;
  private ownBuildRequestInFlight = false;

  constructor(
    private readonly targetDoc: SFProjectProfileDoc,
    private readonly projectService: SFProjectService,
    private readonly draftGenerationService: DraftGenerationService,
    private readonly errorReportingService: ErrorReportingService,
    private readonly destroyRef: DestroyRef
  ) {
    this.reportWhenTurnedOn(targetDoc, isDraftInProgress, () => this.reportDraftStarted());
    this.initialCheck = isDraftInProgress(targetDoc.data) ? this.checkForActiveBuild() : Promise.resolve();
  }

  /**
   * Starts reporting when the target or one of the given source projects starts syncing. A sync that is already running
   * is not reported. Later calls do nothing.
   */
  armSyncWatch(sourceProjectIds: string[]): void {
    if (this.syncWatchArmed) return;
    this.syncWatchArmed = true;
    this.watchForSync(this.targetDoc);
    for (const projectId of new Set(sourceProjectIds)) {
      void this.watchSource(projectId);
    }
  }

  /**
   * Call with true just before this user sends a build request, and with false if the request fails. Changes made in
   * between are never reported, as the request itself marks a draft in progress and starts syncs. Changes after a failed
   * request are reported again.
   */
  setOwnBuildRequestInFlight(inFlight: boolean): void {
    this.ownBuildRequestInFlight = inFlight;
  }

  private async checkForActiveBuild(): Promise<void> {
    // If the user is offline or the request fails, this is undefined, and the flag is treated as left over
    const build = await firstValueFrom(this.draftGenerationService.getBuildProgress(this.targetDoc.id));
    // Check the flag again, as the build may have ended during the request
    if (build == null || !activeBuildStates.includes(build.state) || !isDraftInProgress(this.targetDoc.data)) return;
    this.reportDraftStarted();
  }

  private async watchSource(projectId: string): Promise<void> {
    try {
      // Profile docs carry the sync status
      this.watchForSync(await this.projectService.getProfile(projectId));
    } catch (error) {
      this.errorReportingService.silentError(
        'Failed to watch a project for sync during drafting',
        ErrorReportingService.normalizeError(error)
      );
    }
  }

  private watchForSync(projectDoc: SFProjectProfileDoc): void {
    this.reportWhenTurnedOn(projectDoc, isSFProjectSyncing, () => this.leaveReasons$.next('project_syncing'));
  }

  /** Calls `report` when a remote change turns `isOn` from false to true, except by this user's own build request. */
  private reportWhenTurnedOn(
    projectDoc: SFProjectProfileDoc,
    isOn: (project: SFProjectProfile) => boolean,
    report: () => void
  ): void {
    let wasOn: boolean = projectDoc.data != null && isOn(projectDoc.data);
    projectDoc.remoteChanges$.pipe(quietTakeUntilDestroyed(this.destroyRef)).subscribe(() => {
      if (projectDoc.data == null) return;
      const turnedOn: boolean = !wasOn && isOn(projectDoc.data);
      wasOn = isOn(projectDoc.data);
      if (turnedOn && !this.ownBuildRequestInFlight) report();
    });
  }

  /** Reports the draft start and ends `leave$`, after which any further report has no effect. */
  private reportDraftStarted(): void {
    this.leaveReasons$.next('draft_started');
    this.leaveReasons$.complete();
  }
}

function isDraftInProgress(project: SFProjectProfile | undefined): boolean {
  return project?.translateConfig.draftConfig.draftInProgress === true;
}
