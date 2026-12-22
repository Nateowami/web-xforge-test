import { Injectable } from '@angular/core';
import {
  combineLatest,
  defer,
  EMPTY,
  exhaustMap,
  interval,
  map,
  merge,
  mergeMap,
  Observable,
  of,
  startWith,
  switchMap,
  takeWhile
} from 'rxjs';
import { CommandError, CommandErrorCode } from 'xforge-common/command.service';
import { SFProjectService } from '../../core/sf-project.service';
import {
  DraftApplyJobStatus,
  DraftApplyState,
  isDraftApplyFinished
} from './draft-import-wizard/draft-import-wizard.component';
import { DraftNotificationService } from './draft-notification.service';

/** How often to ask the server whether applying a draft has finished, when notifications are not available. */
export const DRAFT_APPLY_STATUS_POLL_INTERVAL_MS = 5000;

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

/** A background job that is applying a draft. */
interface DraftApplyJob {
  id: string;
  /** Whether the server's notifications will be received. */
  hasNotifications: boolean;
}

/**
 * Starts applying a draft to a project, and follows it until it has finished. Progress comes from notifications, with
 * the server asked for the outcome when notifications are unavailable or could have been missed.
 */
@Injectable({
  providedIn: 'root'
})
export class DraftApplyService {
  constructor(
    private readonly draftNotificationService: DraftNotificationService,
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
    const notifications$: Observable<DraftApplyUpdate> = this.draftNotificationService
      .draftApplyProgress$(projectId)
      .pipe(map(state => ({ state })));
    const reconnected$: Observable<boolean> = this.draftNotificationService.reconnected$(projectId).pipe(
      map(() => true),
      startWith(false)
    );
    const job$: Observable<DraftApplyJob> = defer(() => this.startJobWhenListening(projectId, startJob));

    // combineLatest remembers a reconnection that happens before the job has started
    const missedOutcome$: Observable<DraftApplyUpdate> = combineLatest([reconnected$, job$]).pipe(
      switchMap(([reconnected, job]) =>
        merge(
          reconnected ? of(undefined) : EMPTY,
          job.hasNotifications ? EMPTY : interval(DRAFT_APPLY_STATUS_POLL_INTERVAL_MS)
        ).pipe(exhaustMap(() => this.getJobStatus(job.id)))
      ),
      // The state is only set once the job has finished
      mergeMap(jobStatus => (jobStatus?.state == null ? EMPTY : of({ state: jobStatus.state, jobStatus })))
    );

    // Notifications are subscribed to first, so that none are missed. Whichever source has the final state first wins.
    return merge(notifications$, missedOutcome$).pipe(takeWhile(update => !isDraftApplyFinished(update.state), true));
  }

  private async startJobWhenListening(projectId: string, startJob: () => Promise<string>): Promise<DraftApplyJob> {
    const hasNotifications: boolean = await this.draftNotificationService.whenListening(projectId);
    return { id: await startJob(), hasNotifications };
  }

  /** Gets the status of the job, or undefined if it could not be retrieved this time. */
  private async getJobStatus(jobId: string): Promise<DraftApplyJobStatus | undefined> {
    try {
      return await this.projectService.onlineGetApplyPreTranslationStatus(jobId);
    } catch (err) {
      if (
        err instanceof CommandError &&
        (err.code === CommandErrorCode.Forbidden || err.code === CommandErrorCode.NotFound)
      ) {
        // Asking again would fail the same way
        throw new DraftApplyOutcomeUnknownError(err.message);
      }
      // Network errors and the like are temporary
      return undefined;
    }
  }
}
