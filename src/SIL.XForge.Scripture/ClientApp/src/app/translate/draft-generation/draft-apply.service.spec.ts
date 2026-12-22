import { fakeAsync, TestBed, tick } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { anything, mock, verify, when } from 'ts-mockito';
import { CommandError, CommandErrorCode } from 'xforge-common/command.service';
import { configureTestingModule } from 'xforge-common/test-utils';
import { SFProjectService } from '../../core/sf-project.service';
import {
  DRAFT_APPLY_LISTENING_TIMEOUT_MS,
  DRAFT_APPLY_STATUS_BACKUP_POLL_INTERVAL_MS,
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
const mockProjectService = mock(SFProjectService);

describe('DraftApplyService', () => {
  configureTestingModule(() => ({
    providers: [
      { provide: DraftNotificationService, useMock: mockDraftNotificationService },
      { provide: SFProjectService, useMock: mockProjectService }
    ]
  }));

  it('emits notifications and completes with the final one, without asking the server', fakeAsync(() => {
    const env = new TestEnvironment();
    env.applyDraft();

    env.notifications$.next(env.chapterState);
    env.notifications$.next(env.finalState);
    tick(DRAFT_APPLY_STATUS_BACKUP_POLL_INTERVAL_MS * 2);

    expect(env.updates).toEqual([{ state: env.chapterState }, { state: env.finalState }]);
    expect(env.completed).toBe(true);
    env.verifyStatusChecks(0);
  }));

  it('starts the job only once listening for notifications', fakeAsync(() => {
    const env = new TestEnvironment();
    let startListening!: (isListening: boolean) => void;
    when(mockDraftNotificationService.whenListening('project01')).thenReturn(
      new Promise(resolve => (startListening = resolve))
    );
    env.applyDraft();
    expect(env.notifications$.observed).toBe(true);
    expect(env.startJob).not.toHaveBeenCalled();

    startListening(true);
    tick();
    expect(env.startJob).toHaveBeenCalledTimes(1);
    env.notifications$.next(env.finalState);
  }));

  it('finishes if notifications are available but the final one never arrives', fakeAsync(() => {
    const env = new TestEnvironment();
    env.applyDraft();

    tick(DRAFT_APPLY_STATUS_BACKUP_POLL_INTERVAL_MS);
    env.verifyStatusChecks(1);
    expect(env.completed).toBe(false);

    when(mockProjectService.onlineGetApplyPreTranslationStatus('job01')).thenResolve(env.finishedStatus);
    tick(DRAFT_APPLY_STATUS_BACKUP_POLL_INTERVAL_MS);
    expect(env.updates).toEqual([{ state: env.finalState, jobStatus: env.finishedStatus }]);
    expect(env.completed).toBe(true);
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
    env.notifications$.next(env.finalState);
    expect(env.updates).toEqual([{ state: env.finalState }]);
    expect(env.completed).toBe(true);
  }));

  it('errors if the job cannot be started', fakeAsync(() => {
    const env = new TestEnvironment();
    const error = new CommandError(CommandErrorCode.Forbidden, 'No permission');
    env.startJob.and.rejectWith(error);
    env.applyDraft();

    expect(env.error).toBe(error);
    expect(env.notifications$.observed).toBe(false);
  }));

  describe('when notifications are not available', () => {
    it('polls until the job finishes', fakeAsync(() => {
      const env = new TestEnvironment({ hasNotifications: false });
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
      const env = new TestEnvironment({ hasNotifications: false });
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

    it('stops polling if the final notification arrives after all', fakeAsync(() => {
      const env = new TestEnvironment({ hasNotifications: false });
      env.applyDraft();

      env.notifications$.next(env.finalState);
      tick(DRAFT_APPLY_STATUS_POLL_INTERVAL_MS * 2);

      expect(env.updates).toEqual([{ state: env.finalState }]);
      env.verifyStatusChecks(0);
    }));

    it('keeps polling after a temporary error', fakeAsync(() => {
      const env = new TestEnvironment({ hasNotifications: false });
      when(mockProjectService.onlineGetApplyPreTranslationStatus('job01'))
        .thenReject(new CommandError(CommandErrorCode.Other, '504 Gateway Timeout'))
        .thenResolve(env.finishedStatus);
      env.applyDraft();

      tick(DRAFT_APPLY_STATUS_POLL_INTERVAL_MS);
      expect(env.error).toBeUndefined();
      tick(DRAFT_APPLY_STATUS_POLL_INTERVAL_MS);
      expect(env.completed).toBe(true);
    }));

    for (const code of [CommandErrorCode.Forbidden, CommandErrorCode.NotFound]) {
      it(`stops with an unknown outcome if the server responds with ${CommandErrorCode[code]}`, fakeAsync(() => {
        const env = new TestEnvironment({ hasNotifications: false });
        when(mockProjectService.onlineGetApplyPreTranslationStatus('job01')).thenReject(new CommandError(code, 'No'));
        env.applyDraft();

        tick(DRAFT_APPLY_STATUS_POLL_INTERVAL_MS * 3);
        expect(env.error).toBeInstanceOf(DraftApplyOutcomeUnknownError);
        env.verifyStatusChecks(1);
      }));
    }
  });

  describe('when the connection is restored', () => {
    it('asks the server once, in case the final notification was missed', fakeAsync(() => {
      const env = new TestEnvironment();
      env.applyDraft();

      env.reconnected$.next();
      tick(DRAFT_APPLY_STATUS_POLL_INTERVAL_MS * 2);
      env.verifyStatusChecks(1);
      expect(env.completed).toBe(false);

      when(mockProjectService.onlineGetApplyPreTranslationStatus('job01')).thenResolve(env.finishedStatus);
      env.reconnected$.next();
      tick();
      expect(env.updates).toEqual([{ state: env.finalState, jobStatus: env.finishedStatus }]);
      expect(env.completed).toBe(true);
    }));

    it('asks the server once the job has started, if the connection was restored before that', fakeAsync(() => {
      const env = new TestEnvironment();
      when(mockProjectService.onlineGetApplyPreTranslationStatus('job01')).thenResolve(env.finishedStatus);
      let jobStarted!: (jobId: string) => void;
      env.startJob.and.returnValue(new Promise(resolve => (jobStarted = resolve)));
      env.applyDraft();

      env.reconnected$.next();
      tick();
      env.verifyStatusChecks(0);

      jobStarted('job01');
      tick();
      env.verifyStatusChecks(1);
      expect(env.completed).toBe(true);
    }));
  });
});

class TestEnvironment {
  readonly notifications$ = new Subject<DraftApplyState>();
  readonly reconnected$ = new Subject<void>();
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
  readonly finishedStatus: DraftApplyJobStatus = {
    finished: true,
    state: this.finalState,
    applied: ['GEN 2'],
    failures: []
  };

  readonly updates: DraftApplyUpdate[] = [];
  completed = false;
  error: unknown;

  constructor({ hasNotifications = true }: { hasNotifications?: boolean } = {}) {
    when(mockDraftNotificationService.draftApplyProgress$('project01')).thenReturn(this.notifications$);
    when(mockDraftNotificationService.reconnected$('project01')).thenReturn(this.reconnected$);
    when(mockDraftNotificationService.whenListening('project01')).thenResolve(hasNotifications);
    when(mockProjectService.onlineGetApplyPreTranslationStatus('job01')).thenResolve({
      finished: false,
      applied: [],
      failures: []
    });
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

  verifyStatusChecks(count: number): void {
    verify(mockProjectService.onlineGetApplyPreTranslationStatus(anything())).times(count);
    expect().nothing();
  }
}
