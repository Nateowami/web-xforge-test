import { fakeAsync, TestBed, tick } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { anything, mock, verify, when } from 'ts-mockito';
import { CommandError, CommandErrorCode } from 'xforge-common/command.service';
import { OnlineStatusService } from 'xforge-common/online-status.service';
import { configureTestingModule } from 'xforge-common/test-utils';
import { SFProjectService } from '../../core/sf-project.service';
import {
  DRAFT_APPLY_FINAL_NOTIFICATION_DELAY_MS,
  DRAFT_APPLY_LISTENING_TIMEOUT_MS,
  DRAFT_APPLY_MAX_STATUS_FAILURES,
  DRAFT_APPLY_STATUS_POLL_INTERVAL_MS,
  DraftApplyOutcomeUnknownError,
  DraftApplyService,
  DraftApplyUpdate
} from './draft-apply.service';
import {
  DraftApplyJobStatus,
  DraftApplyState,
  DraftApplyStatus
} from './draft-import-wizard/draft-import-wizard.component';
import { DraftNotificationService } from './draft-notification.service';

const mockDraftNotificationService = mock(DraftNotificationService);
const mockOnlineStatusService = mock(OnlineStatusService);
const mockProjectService = mock(SFProjectService);

describe('DraftApplyService', () => {
  configureTestingModule(() => ({
    providers: [
      { provide: DraftNotificationService, useMock: mockDraftNotificationService },
      { provide: OnlineStatusService, useMock: mockOnlineStatusService },
      { provide: SFProjectService, useMock: mockProjectService }
    ]
  }));

  it('emits notifications, and asks the server how the job ended once the final one arrives', fakeAsync(() => {
    const env = new TestEnvironment();
    env.applyDraft();

    env.notifications$.next(env.chapterState);
    expect(env.updates).toEqual([{ state: env.chapterState }]);

    env.finishJob();
    expect(env.updates).toEqual([
      { state: env.chapterState },
      { state: env.finalState, jobStatus: env.finishedStatus }
    ]);
    expect(env.completed).toBe(true);
    env.verifyStatusChecks(1);
  }));

  it('keeps following the job when the final notification is from another job', fakeAsync(() => {
    const env = new TestEnvironment();
    env.applyDraft();

    env.notifications$.next(env.finalState);
    tick(DRAFT_APPLY_FINAL_NOTIFICATION_DELAY_MS);
    env.verifyStatusChecks(1);
    expect(env.updates).toEqual([]);
    expect(env.completed).toBe(false);

    // The outcome is that of this job, not of the one that was successful
    env.notifications$.next(env.chapterState);
    env.finishJob({ ...env.finishedStatus, state: { ...env.finalState, status: DraftApplyStatus.Failed } });
    expect(env.updates.map(update => update.state.status)).toEqual([
      DraftApplyStatus.Successful,
      DraftApplyStatus.Failed
    ]);
    expect(env.completed).toBe(true);
  }));

  it('uses a final notification that arrives before the identifier of the job', fakeAsync(() => {
    const env = new TestEnvironment();
    let returnJobId!: (jobId: string) => void;
    env.startJob.and.returnValue(new Promise(resolve => (returnJobId = resolve)));
    env.applyDraft();
    env.finishJob();
    expect(env.completed).toBe(false);

    returnJobId('job01');
    tick(DRAFT_APPLY_FINAL_NOTIFICATION_DELAY_MS);
    expect(env.completed).toBe(true);
  }));

  it('starts the job only once listening for notifications', fakeAsync(() => {
    const env = new TestEnvironment();
    let startListening!: () => void;
    when(mockDraftNotificationService.whenListening('project01')).thenReturn(
      new Promise(resolve => (startListening = resolve))
    );
    env.applyDraft();
    expect(env.notifications$.observed).toBe(true);
    expect(env.startJob).not.toHaveBeenCalled();

    startListening();
    tick();
    expect(env.startJob).toHaveBeenCalledTimes(1);
    env.finishJob();
  }));

  it('starts the job without notifications if listening for them takes too long', fakeAsync(() => {
    const env = new TestEnvironment();
    when(mockDraftNotificationService.whenListening('project01')).thenReturn(new Promise(() => {}));
    env.applyDraft();

    tick(DRAFT_APPLY_LISTENING_TIMEOUT_MS - 1);
    expect(env.startJob).not.toHaveBeenCalled();
    tick(1);
    expect(env.startJob).toHaveBeenCalledTimes(1);

    tick(DRAFT_APPLY_STATUS_POLL_INTERVAL_MS);
    env.verifyStatusChecks(1);

    // A notification that arrives after all is still used
    env.finishJob();
    expect(env.completed).toBe(true);
    env.verifyStatusChecks(2);
  }));

  it('errors if the job cannot be started', fakeAsync(() => {
    const env = new TestEnvironment();
    const error = new CommandError(CommandErrorCode.Forbidden, 'No permission');
    env.startJob.and.rejectWith(error);
    env.applyDraft();

    expect(env.error).toBe(error);
    expect(env.notifications$.observed).toBe(false);
  }));

  it('asks the server until the job finishes, if the final notification never arrives', fakeAsync(() => {
    const env = new TestEnvironment();
    env.applyDraft();
    env.verifyStatusChecks(0);

    tick(DRAFT_APPLY_STATUS_POLL_INTERVAL_MS);
    env.verifyStatusChecks(1);
    expect(env.updates).toEqual([]);

    when(mockProjectService.onlineGetApplyPreTranslationStatus('job01')).thenResolve(env.finishedStatus);
    tick(DRAFT_APPLY_STATUS_POLL_INTERVAL_MS);
    expect(env.updates).toEqual([{ state: env.finalState, jobStatus: env.finishedStatus }]);
    expect(env.completed).toBe(true);

    tick(DRAFT_APPLY_STATUS_POLL_INTERVAL_MS * 2);
    env.verifyStatusChecks(2);
  }));

  it('does not ask again while waiting for the server to answer', fakeAsync(() => {
    const env = new TestEnvironment();
    let answer!: (status: DraftApplyJobStatus) => void;
    when(mockProjectService.onlineGetApplyPreTranslationStatus('job01')).thenReturn(
      new Promise(resolve => (answer = resolve))
    );
    env.applyDraft();

    tick(DRAFT_APPLY_STATUS_POLL_INTERVAL_MS * 3);
    env.verifyStatusChecks(1);

    answer(env.finishedStatus);
    tick();
    expect(env.completed).toBe(true);
  }));

  it('stops asking the server once the job is known to have ended after the final notification', fakeAsync(() => {
    const env = new TestEnvironment();
    env.applyDraft();
    env.waitForStatusChecks(1);
    env.verifyStatusChecks(1);

    env.finishJob();
    env.verifyStatusChecks(2);
    expect(env.completed).toBe(true);

    tick(DRAFT_APPLY_STATUS_POLL_INTERVAL_MS * 2);
    env.verifyStatusChecks(2);
  }));

  it('stops with an unknown outcome if the server keeps failing to give the status', fakeAsync(() => {
    const env = new TestEnvironment();
    env.rejectStatusChecks(CommandErrorCode.InternalError, 'Internal error');
    env.applyDraft();

    env.waitForStatusChecks(DRAFT_APPLY_MAX_STATUS_FAILURES - 1);
    expect(env.error).toBeUndefined();

    env.waitForStatusChecks(1);
    expect(env.error).toBeInstanceOf(DraftApplyOutcomeUnknownError);
    env.waitForStatusChecks(2);
    env.verifyStatusChecks(DRAFT_APPLY_MAX_STATUS_FAILURES);
  }));

  it('only gives up on failures in a row', fakeAsync(() => {
    const env = new TestEnvironment();
    env.rejectStatusChecks(CommandErrorCode.InternalError, 'Internal error');
    env.applyDraft();
    env.waitForStatusChecks(DRAFT_APPLY_MAX_STATUS_FAILURES - 1);

    env.resolveStatusChecks(env.unfinishedStatus);
    env.waitForStatusChecks(1);
    env.rejectStatusChecks(CommandErrorCode.InternalError, 'Internal error');
    env.waitForStatusChecks(DRAFT_APPLY_MAX_STATUS_FAILURES - 1);
    expect(env.error).toBeUndefined();

    env.resolveStatusChecks(env.finishedStatus);
    env.waitForStatusChecks(1);
    expect(env.completed).toBe(true);
  }));

  it('does not give up while notifications arrive', fakeAsync(() => {
    const env = new TestEnvironment();
    env.rejectStatusChecks(CommandErrorCode.InternalError, 'Internal error');
    env.applyDraft();

    env.waitForStatusChecks(DRAFT_APPLY_MAX_STATUS_FAILURES - 1);
    env.notifications$.next(env.chapterState);
    env.waitForStatusChecks(DRAFT_APPLY_MAX_STATUS_FAILURES - 1);
    env.finishJob();

    expect(env.error).toBeUndefined();
    expect(env.completed).toBe(true);
  }));

  it('keeps asking for as long as the server cannot be reached', fakeAsync(() => {
    const env = new TestEnvironment();
    env.rejectStatusChecks(CommandErrorCode.Other, '504 Gateway Timeout');
    env.applyDraft();
    env.waitForStatusChecks(DRAFT_APPLY_MAX_STATUS_FAILURES * 2);

    // Without the service worker, requests made while offline do not fail with a 504
    when(mockOnlineStatusService.isOnline).thenReturn(false);
    env.rejectStatusChecks(CommandErrorCode.Other, '0 Unknown Error');
    env.waitForStatusChecks(DRAFT_APPLY_MAX_STATUS_FAILURES * 2);
    expect(env.error).toBeUndefined();

    when(mockOnlineStatusService.isOnline).thenReturn(true);
    env.resolveStatusChecks(env.finishedStatus);
    env.waitForStatusChecks(1);
    expect(env.completed).toBe(true);
  }));

  for (const code of [CommandErrorCode.Forbidden, CommandErrorCode.NotFound]) {
    it(`stops with an unknown outcome if the server responds with ${CommandErrorCode[code]}`, fakeAsync(() => {
      const env = new TestEnvironment();
      env.rejectStatusChecks(code, 'No');
      env.applyDraft();

      tick(DRAFT_APPLY_STATUS_POLL_INTERVAL_MS * 3);
      expect(env.error).toBeInstanceOf(DraftApplyOutcomeUnknownError);
      env.verifyStatusChecks(1);
    }));
  }
});

class TestEnvironment {
  readonly notifications$ = new Subject<DraftApplyState>();
  readonly startJob = jasmine.createSpy<() => Promise<string>>('startJob').and.resolveTo('job01');

  readonly chapterState: DraftApplyState = {
    bookNum: 1,
    chapterNum: 2,
    totalChapters: 0,
    status: DraftApplyStatus.Successful
  };
  readonly finalState: DraftApplyState = {
    bookNum: 0,
    chapterNum: 0,
    totalChapters: 0,
    status: DraftApplyStatus.Successful
  };
  readonly unfinishedStatus: DraftApplyJobStatus = { finished: false, applied: [], failures: [] };
  readonly finishedStatus: DraftApplyJobStatus = {
    finished: true,
    state: this.finalState,
    applied: ['GEN 2'],
    failures: []
  };

  readonly updates: DraftApplyUpdate[] = [];
  completed = false;
  error: unknown;

  constructor() {
    when(mockDraftNotificationService.draftApplyProgress$('project01')).thenReturn(this.notifications$);
    when(mockDraftNotificationService.whenListening('project01')).thenResolve();
    when(mockOnlineStatusService.isOnline).thenReturn(true);
    this.resolveStatusChecks(this.unfinishedStatus);
  }

  applyDraft(): void {
    TestBed.inject(DraftApplyService)
      .applyDraft$('project01', this.startJob)
      .subscribe({
        next: update => this.updates.push(update),
        complete: () => (this.completed = true),
        error: (error: unknown) => (this.error = error)
      });
    tick();
  }

  /** Has the job send its final notification, and then end with the specified status. */
  finishJob(status: DraftApplyJobStatus = this.finishedStatus): void {
    this.notifications$.next(this.finalState);
    this.resolveStatusChecks(status);
    tick(DRAFT_APPLY_FINAL_NOTIFICATION_DELAY_MS);
  }

  resolveStatusChecks(status: DraftApplyJobStatus): void {
    when(mockProjectService.onlineGetApplyPreTranslationStatus('job01')).thenResolve(status);
  }

  rejectStatusChecks(code: CommandErrorCode, message: string): void {
    when(mockProjectService.onlineGetApplyPreTranslationStatus('job01')).thenReject(new CommandError(code, message));
  }

  waitForStatusChecks(count: number): void {
    tick(DRAFT_APPLY_STATUS_POLL_INTERVAL_MS * count);
  }

  verifyStatusChecks(count: number): void {
    verify(mockProjectService.onlineGetApplyPreTranslationStatus(anything())).times(count);
    expect().nothing();
  }
}
