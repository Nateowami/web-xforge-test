import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { anything, deepEqual, mock, verify, when } from 'ts-mockito';
import { CommandError, CommandErrorCode } from 'xforge-common/command.service';
import { ErrorReportingService } from 'xforge-common/error-reporting.service';
import { I18nService } from 'xforge-common/i18n.service';
import { NoticeService } from 'xforge-common/notice.service';
import { configureTestingModule } from 'xforge-common/test-utils';
import { TextDocId } from '../../../core/models/text-doc';
import { SFProjectService } from '../../../core/sf-project.service';
import { TextDocService } from '../../../core/text-doc.service';
import {
  DraftApplyOutcomeUnknownError,
  DraftApplyService,
  DraftApplyUpdate
} from '../../draft-generation/draft-apply.service';
import { DraftApplyStatus } from '../../draft-generation/draft-import-wizard/draft-import-wizard.component';
import { ChapterDraftApplyResult, ChapterDraftApplyService } from './chapter-draft-apply.service';

const mockDraftApplyService = mock(DraftApplyService);
const mockErrorReportingService = mock(ErrorReportingService);
const mockI18nService = mock(I18nService);
const mockNoticeService = mock(NoticeService);
const mockProjectService = mock(SFProjectService);
const mockTextDocService = mock(TextDocService);

describe('ChapterDraftApplyService', () => {
  configureTestingModule(() => ({
    providers: [
      { provide: DraftApplyService, useMock: mockDraftApplyService },
      { provide: ErrorReportingService, useMock: mockErrorReportingService },
      { provide: I18nService, useMock: mockI18nService },
      { provide: NoticeService, useMock: mockNoticeService },
      { provide: SFProjectService, useMock: mockProjectService },
      { provide: TextDocService, useMock: mockTextDocService }
    ]
  }));

  it('asks the server to apply the draft of the chapter', async () => {
    const env = new TestEnvironment();
    let startJob: (() => Promise<string>) | undefined;
    when(mockDraftApplyService.applyDraft$('project01', anything())).thenCall((_, start: () => Promise<string>) => {
      startJob = start;
      return env.updates$;
    });
    when(
      mockProjectService.onlineApplyPreTranslationToProject('project01', 'GEN 2', 'project01', env.timestamp)
    ).thenResolve('job01');

    env.service.applyDraft(env.chapter, env.timestamp);

    expect(await startJob!()).toEqual('job01');
  });

  it('is applying the draft of only that chapter until the final state is known', () => {
    const env = new TestEnvironment();
    expect(env.service.isApplying(env.chapter)).toBe(false);

    env.service.applyDraft(env.chapter, env.timestamp);
    expect(env.service.isApplying(env.chapter)).toBe(true);
    expect(env.service.isApplying(env.otherChapter)).toBe(false);

    env.updates$.next({ state: { bookNum: 1, chapterNum: 2, totalChapters: 1, status: DraftApplyStatus.Successful } });
    expect(env.service.isApplying(env.chapter)).toBe(true);
    expect(env.results).toEqual([]);
    verify(mockTextDocService.notifyChanges(anything())).never();

    env.finish(DraftApplyStatus.Successful);
    expect(env.service.isApplying(env.chapter)).toBe(false);
    expect(env.results).toEqual([{ textDocId: env.chapter, successful: true }]);
    verify(mockTextDocService.notifyChanges(env.chapter)).once();
    verify(mockNoticeService.showError(anything())).never();
  });

  it('reports that applying the draft was not successful', () => {
    const env = new TestEnvironment();
    env.service.applyDraft(env.chapter, env.timestamp);

    env.finish(DraftApplyStatus.Failed);

    expect(env.service.isApplying(env.chapter)).toBe(false);
    expect(env.results).toEqual([{ textDocId: env.chapter, successful: false }]);
    verify(mockNoticeService.showError('Failed: Genesis 2')).once();
    // The server has already reported the cause
    verify(mockErrorReportingService.silentError(anything(), anything())).never();
  });

  it('asks the user to check the chapter if the outcome is unknown', () => {
    const env = new TestEnvironment();
    env.service.applyDraft(env.chapter, env.timestamp);

    env.updates$.error(new DraftApplyOutcomeUnknownError());

    expect(env.service.isApplying(env.chapter)).toBe(false);
    expect(env.results).toEqual([]);
    // The draft may have been applied, so this is not reported as an error
    verify(mockNoticeService.showError(anything())).never();
    verify(mockErrorReportingService.silentError(anything(), anything())).never();
    // The notice names the chapter, as the user may have moved to another one
    verify(mockI18nService.localizeBookChapter(1, 2)).once();
    verify(mockNoticeService.show(anything())).once();
    verify(mockTextDocService.notifyChanges(env.chapter)).once();
  });

  for (const { description, error, reported } of [
    {
      description: 'without reporting a missing permission',
      error: new CommandError(CommandErrorCode.Forbidden, 'No Permission'),
      reported: false
    },
    {
      description: 'without reporting a network error',
      error: new CommandError(CommandErrorCode.Other, '504 Gateway Timeout'),
      reported: false
    },
    {
      description: 'and reports any other error',
      error: new CommandError(CommandErrorCode.Other, 'Unknown error'),
      reported: true
    }
  ]) {
    it(`shows an error if applying the draft could not start, ${description}`, () => {
      const env = new TestEnvironment();
      env.service.applyDraft(env.chapter, env.timestamp);

      env.updates$.error(error);

      expect(env.service.isApplying(env.chapter)).toBe(false);
      verify(mockNoticeService.showError(anything())).once();
      verify(mockErrorReportingService.silentError(anything(), anything())).times(reported ? 1 : 0);
      verify(mockTextDocService.notifyChanges(anything())).never();
    });
  }
});

class TestEnvironment {
  readonly chapter = new TextDocId('project01', 1, 2);
  readonly otherChapter = new TextDocId('project01', 1, 3);
  readonly timestamp = new Date('2026-01-01T00:00:00Z');
  readonly updates$ = new Subject<DraftApplyUpdate>();
  readonly results: ChapterDraftApplyResult[] = [];
  readonly service: ChapterDraftApplyService;

  constructor() {
    when(mockDraftApplyService.applyDraft$('project01', anything())).thenReturn(this.updates$);
    when(mockI18nService.localizeBookChapter(1, 2)).thenReturn('Genesis 2');
    when(
      mockI18nService.translateStatic(
        'editor_draft_tab.error_applying_draft_to_chapter',
        deepEqual({ bookChapterName: 'Genesis 2' })
      )
    ).thenReturn('Failed: Genesis 2');
    this.service = TestBed.inject(ChapterDraftApplyService);
    this.service.finished$.subscribe(result => this.results.push(result));
  }

  finish(status: DraftApplyStatus): void {
    this.updates$.next({ state: { bookNum: 0, chapterNum: 0, totalChapters: 0, status: status } });
    this.updates$.complete();
  }
}
