import { DestroyRef } from '@angular/core';
import { SFProjectProfile } from 'realtime-server/lib/esm/scriptureforge/models/sf-project';
import { firstValueFrom } from 'rxjs';
import { ErrorReportingService } from 'xforge-common/error-reporting.service';
import { quietTakeUntilDestroyed } from 'xforge-common/util/rxjs-util';
import { SFProjectProfileDoc } from '../../../core/models/sf-project-profile-doc';
import { SFProjectService } from '../../../core/sf-project.service';
import { isSFProjectSyncing } from '../../../sync/sync.component';
import { activeBuildStates } from '../draft-generation';
import { DraftGenerationService } from '../draft-generation.service';
import { NewDraftAbortMode } from './new-draft-logic-handler';

/**
 * Watches the projects involved in a new draft for remote changes that end the draft wizard, and calls `abort` for them:
 *
 * - `draft_started`: the target project's `draftInProgress` flag turned on, or it was already on at construction and the
 *   server has an active build (see {@link initialCheck}). A project can only have one build at a time.
 * - `project_syncing`: the target or a source project started syncing after {@link armSyncWatch} was called. This can
 *   change the available books and chapters.
 *
 * Starting a draft turns the flag on and then syncs the projects, so `abort` must ignore calls after the first.
 *
 * While this user's own build request is in flight, nothing is reported until it fails (see
 * {@link setOwnBuildRequestInFlight}).
 */
export class NewDraftProjectWatcher {
  /**
   * Resolves once it is known whether a build was already active on construction, and any such build has been reported.
   * Wait for this before calling {@link armSyncWatch}, so that the build's syncs are not reported before the build.
   *
   * The server is asked because the `draftInProgress` flag can be left over from a build that never reported back. A
   * leftover flag does not hide a later draft start: once Serval confirms that no build is running, the backend turns
   * the flag off before turning it on for the new draft.
   */
  readonly initialCheck: Promise<void>;

  private syncWatchArmed = false;
  private ownBuildRequestInFlight = false;
  /** What would have been reported if this user's own build request had not been in flight. */
  private readonly unreportedModes = new Set<NewDraftAbortMode>();

  constructor(
    private readonly targetDoc: SFProjectProfileDoc,
    private readonly abort: (mode: NewDraftAbortMode) => void,
    private readonly projectService: SFProjectService,
    private readonly draftGenerationService: DraftGenerationService,
    private readonly errorReportingService: ErrorReportingService,
    private readonly destroyRef: DestroyRef
  ) {
    this.abortWhenTurnedOn(targetDoc, isDraftInProgress, 'draft_started');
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
   * Call with true just before this user sends a build request, and with false if the request is rejected and the user
   * stays in the wizard. Changes made in between are held back, as an accepted request itself marks a draft in progress
   * and starts syncs. A rejected request has changed nothing, so the held back changes were made by someone else and are
   * reported then.
   */
  setOwnBuildRequestInFlight(inFlight: boolean): void {
    this.ownBuildRequestInFlight = inFlight;
    if (!inFlight) this.reportHeldBackChanges();
  }

  private reportHeldBackChanges(): void {
    // A draft start that has since failed or been cancelled leaves no draft to show. A sync matters even if it has
    // finished, as it can have changed the available books and chapters.
    if (this.unreportedModes.has('draft_started') && isDraftInProgress(this.targetDoc.data)) {
      this.abort('draft_started');
    } else if (this.unreportedModes.has('project_syncing')) {
      this.abort('project_syncing');
    }
    this.unreportedModes.clear();
  }

  private async checkForActiveBuild(): Promise<void> {
    // If the user is offline or the request fails, this is undefined, and the flag is treated as left over
    const build = await firstValueFrom(this.draftGenerationService.getBuildProgress(this.targetDoc.id));
    // Check the flag again, as the build may have ended during the request
    if (build == null || !activeBuildStates.includes(build.state) || !isDraftInProgress(this.targetDoc.data)) return;
    this.abort('draft_started');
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
    this.abortWhenTurnedOn(projectDoc, isSFProjectSyncing, 'project_syncing');
  }

  /**
   * Aborts with `mode` when a remote change turns `isOn` from false to true, or records `mode` for later if this user's
   * own build request is in flight.
   */
  private abortWhenTurnedOn(
    projectDoc: SFProjectProfileDoc,
    isOn: (project: SFProjectProfile) => boolean,
    mode: NewDraftAbortMode
  ): void {
    let wasOn: boolean = projectDoc.data != null && isOn(projectDoc.data);
    projectDoc.remoteChanges$.pipe(quietTakeUntilDestroyed(this.destroyRef)).subscribe(() => {
      if (projectDoc.data == null) return;
      const turnedOn: boolean = !wasOn && isOn(projectDoc.data);
      wasOn = isOn(projectDoc.data);
      if (!turnedOn) return;
      if (this.ownBuildRequestInFlight) {
        this.unreportedModes.add(mode);
      } else {
        this.abort(mode);
      }
    });
  }
}

function isDraftInProgress(project: SFProjectProfile | undefined): boolean {
  return project?.translateConfig.draftConfig.draftInProgress === true;
}
