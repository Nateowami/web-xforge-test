import { DestroyRef } from '@angular/core';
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
 * `leave$`.
 *
 * - From construction on, the target project's `draftInProgress` flag changing from false to true is reported as a
 *   draft start.
 * - A flag that is already true on construction either belongs to a build (e.g. the page was refreshed during a build, or
 *   another user started one while the wizard was loading), or was left over from a build that never reported back. The
 *   server is asked which it is (see {@link initialCheck}), and an active build is reported as a draft start. Once
 *   Serval confirms that no build is running, the backend clears a leftover flag before it marks a new draft in
 *   progress, so a later draft start still flips it.
 * - A project starting to sync is only reported once {@link armSyncWatch} is called. A project that is already syncing
 *   then is the baseline, not a start.
 * - A draft start is final: `leave$` completes after it, so the sync that starting a draft causes is not reported.
 * - While this user's own build request is in flight (see {@link setOwnBuildRequestInFlight}), nothing is reported and
 *   nothing completes; the changes only move the baselines. So if the request fails and the backend clears the flag
 *   again, a later draft start or sync is still reported.
 */
export class NewDraftProjectWatcher {
  private readonly leaveReasons$ = new Subject<NewDraftLeaveReason>();
  readonly leave$: Observable<NewDraftLeaveReason> = this.leaveReasons$.asObservable();

  /**
   * Resolves once it is known whether a build was already active on construction, and any such build has been reported.
   * Wait for this before calling {@link armSyncWatch}, so that the build's syncs are not reported instead of the build.
   */
  readonly initialCheck: Promise<void>;

  private syncWatchArmed = false;
  private wasDraftInProgress: boolean;
  private draftStarted = false;
  private ownBuildRequestInFlight = false;

  constructor(
    private readonly targetDoc: SFProjectProfileDoc,
    private readonly projectService: SFProjectService,
    private readonly draftGenerationService: DraftGenerationService,
    private readonly errorReportingService: ErrorReportingService,
    private readonly destroyRef: DestroyRef
  ) {
    this.wasDraftInProgress = this.isDraftInProgress();
    this.watch(targetDoc, true);
    this.initialCheck = this.wasDraftInProgress ? this.checkForActiveBuild() : Promise.resolve();
  }

  /** Starts reporting syncs of the target and the given source projects. Later calls do nothing. */
  armSyncWatch(sourceProjectIds: string[]): void {
    if (this.syncWatchArmed) return;
    this.syncWatchArmed = true;
    for (const projectId of new Set(sourceProjectIds)) {
      void this.watchSource(projectId);
    }
  }

  /** Call with true just before this user sends a build request, and with false if the request fails. */
  setOwnBuildRequestInFlight(inFlight: boolean): void {
    this.ownBuildRequestInFlight = inFlight;
  }

  private async checkForActiveBuild(): Promise<void> {
    // This is undefined, i.e. the flag is treated as left over, if the user is offline or the request fails
    const build = await firstValueFrom(this.draftGenerationService.getBuildProgress(this.targetDoc.id));
    // The flag may have changed during the request: off if the build ended, or off and on for an already reported start
    if (build == null || !activeBuildStates.includes(build.state) || !this.isDraftInProgress()) return;
    this.reportDraftStarted();
  }

  private async watchSource(projectId: string): Promise<void> {
    try {
      // Profile docs carry the sync status
      this.watch(await this.projectService.getProfile(projectId), false);
    } catch (error) {
      this.errorReportingService.silentError(
        'Failed to watch a project for sync during drafting',
        ErrorReportingService.normalizeError(error)
      );
    }
  }

  private watch(projectDoc: SFProjectProfileDoc, isTarget: boolean): void {
    let wasSyncing = projectDoc.data != null && isSFProjectSyncing(projectDoc.data);
    projectDoc.remoteChanges$.pipe(quietTakeUntilDestroyed(this.destroyRef)).subscribe(() => {
      if (projectDoc.data == null || this.draftStarted) return;
      const syncing = isSFProjectSyncing(projectDoc.data);
      const syncStarted = this.syncWatchArmed && syncing && !wasSyncing;
      wasSyncing = syncing;

      if (isTarget) {
        const draftInProgress = this.isDraftInProgress();
        const draftStarted = draftInProgress && !this.wasDraftInProgress;
        this.wasDraftInProgress = draftInProgress;
        if (draftStarted && !this.ownBuildRequestInFlight) {
          this.reportDraftStarted();
          return;
        }
      }
      if (syncStarted && !this.ownBuildRequestInFlight) this.leaveReasons$.next('project_syncing');
    });
  }

  private reportDraftStarted(): void {
    if (this.draftStarted) return;
    this.draftStarted = true;
    this.leaveReasons$.next('draft_started');
    this.leaveReasons$.complete();
  }

  private isDraftInProgress(): boolean {
    return this.targetDoc.data?.translateConfig.draftConfig.draftInProgress === true;
  }
}
