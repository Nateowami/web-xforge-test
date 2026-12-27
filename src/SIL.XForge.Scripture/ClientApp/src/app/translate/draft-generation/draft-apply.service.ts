import { Injectable } from '@angular/core';
import {
  defer,
  EMPTY,
  exhaustMap,
  firstValueFrom,
  from,
  interval,
  map,
  merge,
  mergeMap,
  Observable,
  of,
  race,
  switchMap,
  takeWhile,
  tap,
  timer
} from 'rxjs';
import { CommandError, CommandErrorCode, isNetworkError } from 'xforge-common/command.service';
import { OnlineStatusService } from 'xforge-common/online-status.service';
import { SFProjectService } from '../../core/sf-project.service';
import {
  DraftApplyJobStatus,
  DraftApplyState,
  isDraftApplyFinished
} from './draft-import-wizard/draft-import-wizard.component';
import { DraftNotificationService } from './draft-notification.service';

/**
 * How often to ask the server whether applying a draft has finished. Notifications can be unavailable, or lost without
 * this being detected, so the final notification may never arrive.
 */
export const DRAFT_APPLY_STATUS_POLL_INTERVAL_MS = 5000;

/**
 * How long to wait for notifications to be available before starting to apply the draft without them. If a firewall
 * silently drops the requests, SignalR can take minutes to give up.
 */
export const DRAFT_APPLY_LISTENING_TIMEOUT_MS = 5000;

/**
 * How many times in a row the server can fail to give the status before giving up. This is only for errors that waiting
 * for the connection to recover would not fix.
 */
export const DRAFT_APPLY_MAX_STATUS_FAILURES = 5;

/** Progress in applying a draft. The last update has the final state. */
export interface DraftApplyUpdate {
  state: DraftApplyState;
  /**
   * Set if the final state came from asking the server, rather than from a notification. The notifications for some of
   * the chapters may have been missed, and this has the outcome of every chapter.
   */
  jobStatus?: DraftApplyJobStatus;
}

/** Applying a draft was started, but the server will not say how it ended. The draft may have been applied. */
export class DraftApplyOutcomeUnknownError extends Error {}

/**
 * Starts applying a draft to a project, and follows it until it has finished. Progress comes from notifications. As
 * these can be unavailable or missed, the server is also asked regularly whether applying the draft has finished.
 */
@Injectable({
  providedIn: 'root'
})
export class DraftApplyService {
  constructor(
    private readonly draftNotificationService: DraftNotificationService,
    private readonly onlineStatusService: OnlineStatusService,
    private readonly projectService: SFProjectService
  ) {}

  /**
   * Applies a draft when subscribed to. Emits the progress, and completes after emitting the final state.
   * Errors if the job could not be started, or with DraftApplyOutcomeUnknownError if its outcome cannot be determined.
   *
   * @param projectId The project the draft belongs to, which the notifications are sent for.
   * @param startJob Asks the server to apply the draft, and returns the identifier of the background job.
   */
  applyDraft$(projectId: string, startJob: () => Promise<string>): Observable<DraftApplyUpdate> {
    return defer(() => {
      let statusFailures = 0;

      const notifications$: Observable<DraftApplyUpdate> = this.draftNotificationService
        .draftApplyProgress$(projectId)
        .pipe(
          // While notifications arrive, the final one can be expected to as well, so there is no need to give up
          tap(() => (statusFailures = 0)),
          map(state => ({ state }))
        );

      const getJobStatus = async (jobId: string): Promise<DraftApplyJobStatus | undefined> => {
        try {
          const jobStatus: DraftApplyJobStatus | undefined =
            await this.projectService.onlineGetApplyPreTranslationStatus(jobId);
          statusFailures = 0;
          return jobStatus;
        } catch (err) {
          if (this.isConnectionProblem(err)) return undefined;
          statusFailures++;
          if (this.isRefusal(err) || statusFailures >= DRAFT_APPLY_MAX_STATUS_FAILURES) {
            throw new DraftApplyOutcomeUnknownError(err instanceof Error ? err.message : undefined);
          }
          return undefined;
        }
      };

      const outcome$: Observable<DraftApplyUpdate> = defer(() => this.startJob(projectId, startJob)).pipe(
        switchMap(jobId => interval(DRAFT_APPLY_STATUS_POLL_INTERVAL_MS).pipe(exhaustMap(() => getJobStatus(jobId)))),
        // The state is only set once the job has finished
        mergeMap(jobStatus => (jobStatus?.state == null ? EMPTY : of({ state: jobStatus.state, jobStatus: jobStatus })))
      );

      // Notifications are subscribed to first, so that none are missed. Whichever source has the final state first wins.
      return merge(notifications$, outcome$).pipe(takeWhile(update => !isDraftApplyFinished(update.state), true));
    });
  }

  /** Starts the job once listening for notifications, or without them if that takes too long. */
  private async startJob(projectId: string, startJob: () => Promise<string>): Promise<string> {
    await firstValueFrom(
      race(from(this.draftNotificationService.whenListening(projectId)), timer(DRAFT_APPLY_LISTENING_TIMEOUT_MS))
    );
    return await startJob();
  }

  /** Whether the server could not be reached, in which case it can be asked again once the connection recovers. */
  private isConnectionProblem(err: unknown): boolean {
    return isNetworkError(err) || !this.onlineStatusService.isOnline;
  }

  /** Whether the server will not give the status of the job, so that asking again would fail the same way. */
  private isRefusal(err: unknown): boolean {
    return (
      err instanceof CommandError && (err.code === CommandErrorCode.Forbidden || err.code === CommandErrorCode.NotFound)
    );
  }
}
