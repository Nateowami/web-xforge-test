import { Injectable } from '@angular/core';
import {
  defer,
  EMPTY,
  exhaustMap,
  filter,
  firstValueFrom,
  from,
  interval,
  map,
  merge,
  mergeMap,
  Observable,
  of,
  race,
  ReplaySubject,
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
 * How long to wait after a final notification before asking the server how the job ended. The job sends the notification
 * just before it ends, so the server does not know the outcome immediately.
 */
export const DRAFT_APPLY_FINAL_NOTIFICATION_DELAY_MS = 1000;

/**
 * How long to wait for notifications to be available before starting to apply the draft without them. If a firewall
 * silently drops the requests, SignalR can take minutes to give up.
 */
export const DRAFT_APPLY_LISTENING_TIMEOUT_MS = 5000;

/**
 * How many times in a row the server can fail to give the status before giving up. Failures to reach the server are not
 * counted, as the server can be asked again once the connection recovers.
 */
export const DRAFT_APPLY_MAX_STATUS_FAILURES = 5;

/** Progress in applying a draft. The last update has the final state. */
export interface DraftApplyUpdate {
  state: DraftApplyState;
  /**
   * Set only with the final state. This has the outcome of every chapter, whereas chapter notifications can be missed,
   * or be from another job for the same project.
   */
  jobStatus?: DraftApplyJobStatus;
}

/** Applying a draft was started, but the server will not say how it ended. The draft may have been applied. */
export class DraftApplyOutcomeUnknownError extends Error {}

/**
 * Starts applying a draft to a project, and follows it until it has finished. Progress comes from notifications, but how
 * it ended always comes from asking the server about the job. Notifications can be unavailable or missed, and are sent to
 * everyone listening to the project without identifying the job, so a final notification may be from another job.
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
      // Replayed because the job can finish before the request that starts it returns the job's identifier
      const finalNotification$ = new ReplaySubject<void>(1);

      const notifications$: Observable<DraftApplyUpdate> = this.draftNotificationService
        .draftApplyProgress$(projectId)
        .pipe(
          tap(state => {
            // While notifications arrive, the job is probably still running, so there is no need to give up
            statusFailures = 0;
            if (isDraftApplyFinished(state)) finalNotification$.next();
          }),
          filter(state => !isDraftApplyFinished(state)),
          map(state => ({ state: state }))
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
        switchMap(jobId =>
          merge(
            interval(DRAFT_APPLY_STATUS_POLL_INTERVAL_MS),
            finalNotification$.pipe(switchMap(() => timer(DRAFT_APPLY_FINAL_NOTIFICATION_DELAY_MS)))
          ).pipe(exhaustMap(() => getJobStatus(jobId)))
        ),
        // The state is only set once the job has finished
        mergeMap(jobStatus => (jobStatus?.state == null ? EMPTY : of({ state: jobStatus.state, jobStatus: jobStatus })))
      );

      // Notifications are subscribed to first, so that none are missed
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
