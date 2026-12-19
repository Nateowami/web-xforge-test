import { DestroyRef } from '@angular/core';
import { Observable, Subject } from 'rxjs';
import { ErrorReportingService } from 'xforge-common/error-reporting.service';
import { quietTakeUntilDestroyed } from 'xforge-common/util/rxjs-util';
import { SFProjectProfileDoc } from '../../../core/models/sf-project-profile-doc';
import { SFProjectService } from '../../../core/sf-project.service';
import { isSFProjectSyncing } from '../../../sync/sync.component';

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
 * - The target project being marked as drafting (`draftInProgress` turning on) is reported from the start.
 * - A project starting to sync is only reported once {@link armSyncWatch} is called. A project that is already syncing
 *   then is the baseline, not a start.
 * - Starting a draft marks the target as drafting and then syncs the projects, so a sync that starts while the target
 *   is marked as drafting is reported as a draft start. This also catches a draft start when the flag was already on.
 */
export class NewDraftProjectWatcher {
  private readonly leaveReasons$ = new Subject<NewDraftLeaveReason>();
  readonly leave$: Observable<NewDraftLeaveReason> = this.leaveReasons$.asObservable();

  private syncWatchArmed = false;
  private wasDraftInProgress: boolean;

  constructor(
    private readonly targetDoc: SFProjectProfileDoc,
    private readonly projectService: SFProjectService,
    private readonly errorReportingService: ErrorReportingService,
    private readonly destroyRef: DestroyRef
  ) {
    this.wasDraftInProgress = this.isDraftInProgress();
    this.watch(targetDoc, true);
  }

  /** Starts reporting syncs of the target and the given source projects. Later calls do nothing. */
  armSyncWatch(sourceProjectIds: string[]): void {
    if (this.syncWatchArmed) return;
    this.syncWatchArmed = true;
    for (const projectId of new Set(sourceProjectIds)) {
      void this.watchSource(projectId);
    }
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
      if (projectDoc.data == null) return;
      const syncing = isSFProjectSyncing(projectDoc.data);
      const syncStarted = this.syncWatchArmed && syncing && !wasSyncing;
      wasSyncing = syncing;

      const draftInProgress = this.isDraftInProgress();
      const draftMarkedInProgress = isTarget && draftInProgress && !this.wasDraftInProgress;
      if (isTarget) this.wasDraftInProgress = draftInProgress;

      if (draftMarkedInProgress || (syncStarted && draftInProgress)) this.leaveReasons$.next('draft_started');
      else if (syncStarted) this.leaveReasons$.next('project_syncing');
    });
  }

  private isDraftInProgress(): boolean {
    return this.targetDoc.data?.translateConfig.draftConfig.draftInProgress === true;
  }
}
