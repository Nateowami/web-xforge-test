import { ComponentFixture, fakeAsync, flush, TestBed, tick } from '@angular/core/testing';
import { MatIcon } from '@angular/material/icon';
import { MatProgressBar } from '@angular/material/progress-bar';
import { MatSelect, MatSelectChange } from '@angular/material/select';
import { MatTooltip } from '@angular/material/tooltip';
import { By } from '@angular/platform-browser';
import { Canon } from '@sillsdev/scripture';
import { QuillService } from 'ngx-quill';
import { TranslocoMarkupModule } from 'ngx-transloco-markup';
import { Delta } from 'quill';
import { SFProjectRole } from 'realtime-server/lib/esm/scriptureforge/models/sf-project-role';
import { createTestProjectProfile } from 'realtime-server/lib/esm/scriptureforge/models/sf-project-test-data';
import { ParagraphBreakFormat, QuoteFormat } from 'realtime-server/lib/esm/scriptureforge/models/translate-config';
import { DeltaOperation } from 'rich-text';
import { BehaviorSubject, firstValueFrom, of, Subject, takeWhile } from 'rxjs';
import { anything, deepEqual, mock, resetCalls, verify, when } from 'ts-mockito';
import { ActivatedProjectService } from 'xforge-common/activated-project.service';
import { AuthService } from 'xforge-common/auth.service';
import { CommandError, CommandErrorCode } from 'xforge-common/command.service';
import { DialogService } from 'xforge-common/dialog.service';
import { ErrorReportingService } from 'xforge-common/error-reporting.service';
import { ExternalUrlService } from 'xforge-common/external-url.service';
import { I18nService } from 'xforge-common/i18n.service';
import { NoticeService } from 'xforge-common/notice.service';
import { OnlineStatusService } from 'xforge-common/online-status.service';
import { provideTestOnlineStatus } from 'xforge-common/test-online-status-providers';
import { TestOnlineStatusService } from 'xforge-common/test-online-status.service';
import { provideTestRealtime } from 'xforge-common/test-realtime-providers';
import { configureTestingModule, getTestTranslocoModule } from 'xforge-common/test-utils';
import { SFProjectProfileDoc } from '../../../core/models/sf-project-profile-doc';
import { SF_TYPE_REGISTRY } from '../../../core/models/sf-type-registry';
import { Revision } from '../../../core/paratext.service';
import { ProjectNotificationService } from '../../../core/project-notification.service';
import { SFProjectService } from '../../../core/sf-project.service';
import { TextDocService } from '../../../core/text-doc.service';
import { BuildDto, ServalBuildDiagnostic, ServalDiagnosticCode } from '../../../machine-api/build-dto';
import { BuildStates } from '../../../machine-api/build-states';
import { provideQuillRegistrations } from '../../../shared/text/quill-editor-registration/quill-providers';
import { EDITOR_READY_TIMEOUT } from '../../../shared/text/text.component';
import { DraftGenerationService } from '../../draft-generation/draft-generation.service';
import { DraftHandlingService } from '../../draft-generation/draft-handling.service';
import {
  DraftApplyState,
  DraftApplyStatus
} from '../../draft-generation/draft-import-wizard/draft-import-wizard.component';
import { DraftNotificationService } from '../../draft-generation/draft-notification.service';
import { HistoryRevisionFormatPipe } from '../editor-history/history-chooser/history-revision-format.pipe';
import { APPLY_STATUS_CHECK_INTERVAL_MS, EditorDraftComponent } from './editor-draft.component';

const mockActivatedProjectService = mock(ActivatedProjectService);
const mockAuthService = mock(AuthService);
const mockDialogService = mock(DialogService);
const mockDraftGenerationService = mock(DraftGenerationService);
const mockDraftHandlingService = mock(DraftHandlingService);
const mockDraftNotificationService = mock(DraftNotificationService);
const mockErrorReportingService = mock(ErrorReportingService);
const mockI18nService = mock(I18nService);
const mockNoticeService = mock(NoticeService);
const mockProjectNotificationService = mock(ProjectNotificationService);
const mockSFProjectService = mock(SFProjectService);
const mockTextDocService = mock(TextDocService);
const mockUrlService = mock(ExternalUrlService);

describe('EditorDraftComponent', () => {
  let fixture: ComponentFixture<EditorDraftComponent>;
  let component: EditorDraftComponent;
  let testOnlineStatus: TestOnlineStatusService;
  const buildProgress$ = new BehaviorSubject<BuildDto | undefined>(undefined);
  let buildNotification$: Subject<unknown>;

  configureTestingModule(() => ({
    imports: [
      HistoryRevisionFormatPipe,
      EditorDraftComponent,
      MatProgressBar,
      MatSelect,
      MatIcon,
      MatTooltip,
      getTestTranslocoModule(),
      TranslocoMarkupModule
    ],
    providers: [
      provideQuillRegistrations(),
      provideTestOnlineStatus(),
      provideTestRealtime(SF_TYPE_REGISTRY),
      { provide: ActivatedProjectService, useMock: mockActivatedProjectService },
      { provide: AuthService, useMock: mockAuthService },
      { provide: DialogService, useMock: mockDialogService },
      { provide: DraftGenerationService, useMock: mockDraftGenerationService },
      { provide: DraftHandlingService, useMock: mockDraftHandlingService },
      { provide: DraftNotificationService, useMock: mockDraftNotificationService },
      { provide: ErrorReportingService, useMock: mockErrorReportingService },
      { provide: ExternalUrlService, useMock: mockUrlService },
      { provide: I18nService, useMock: mockI18nService },
      { provide: OnlineStatusService, useClass: TestOnlineStatusService },
      { provide: ProjectNotificationService, useMock: mockProjectNotificationService },
      { provide: NoticeService, useMock: mockNoticeService },
      { provide: SFProjectService, useMock: mockSFProjectService },
      { provide: TextDocService, useMock: mockTextDocService }
    ]
  }));

  beforeEach(async () => {
    // Pre-load Quill before each test to avoid async Quill import issues
    const quillService = TestBed.inject(QuillService);
    await firstValueFrom(quillService.getQuill());
  });

  beforeEach(() => {
    buildProgress$.next({ state: BuildStates.Completed } as BuildDto);
    const defaultProjectDoc: SFProjectProfileDoc = { data: createTestProjectProfile() } as SFProjectProfileDoc;
    when(mockActivatedProjectService.projectDoc$).thenReturn(of(defaultProjectDoc));
    when(mockActivatedProjectService.projectId$).thenReturn(of('targetProjectId'));
    when(mockDraftGenerationService.getBuildHistory(anything())).thenReturn(
      of([{ state: BuildStates.Completed } as BuildDto])
    );
    when(mockDraftGenerationService.getLastCompletedBuild(anything())).thenReturn(of(undefined));
    when(mockDraftGenerationService.pollBuildProgress(anything())).thenReturn(buildProgress$.asObservable());
    when(mockDraftHandlingService.getBookDraft(anything(), anything())).thenResolve(bookDraftByChapters);
    when(mockDraftHandlingService.opsHaveContent(anything())).thenReturn(true);
    when(mockSFProjectService.hasDraft(anything())).thenReturn(true);
    when(mockSFProjectService.hasDraft(anything(), anything(), anything(), anything())).thenReturn(true);
    buildNotification$ = new Subject<unknown>();
    when(mockProjectNotificationService.buildProgress$('targetProjectId')).thenReturn(buildNotification$);
    const draftApplyProgress$ = new Subject<DraftApplyState>();
    when(mockDraftNotificationService.draftApplyProgress$('targetProjectId')).thenReturn(draftApplyProgress$);

    fixture = TestBed.createComponent(EditorDraftComponent);
    component = fixture.componentInstance;

    when(
      mockSFProjectService.onlineApplyPreTranslationToProject(anything(), anything(), anything(), anything())
    ).thenCall(() => {
      // Simulate the SignalR service emitting that the draft is being applied then successful
      tick();
      draftApplyProgress$.next({
        bookNum: 0,
        chapterNum: 0,
        totalChapters: 0,
        status: DraftApplyStatus.InProgress
      });
      tick();
      draftApplyProgress$.next({
        bookNum: 0,
        chapterNum: 0,
        totalChapters: 0,
        status: DraftApplyStatus.Successful
      });
    });

    testOnlineStatus = TestBed.inject(OnlineStatusService) as TestOnlineStatusService;

    component.projectId = 'targetProjectId';
    component.bookNum = 1;
    component.chapter = 1;
    component.isRightToLeft = false;
    component.ngOnChanges();
  });

  it('should handle offline when component created', fakeAsync(() => {
    testOnlineStatus.setIsOnline(false);
    fixture.detectChanges();
    expect(component.draftCheckState).toEqual('draft-unknown');
    expect(component.draftText).not.toBeUndefined();
    flush();
  }));

  it('should refresh build history when a build notification is received', fakeAsync(() => {
    const testProjectDoc: SFProjectProfileDoc = {
      data: createTestProjectProfile()
    } as SFProjectProfileDoc;
    when(mockDraftGenerationService.getGeneratedDraftHistory(anything(), anything(), anything())).thenReturn(
      of(draftHistory)
    );
    when(mockActivatedProjectService.changes$).thenReturn(of(testProjectDoc));
    spyOn<any>(component, 'getTargetOps').and.returnValue(of(targetDelta.ops!));
    fixture.detectChanges();
    tick(EDITOR_READY_TIMEOUT);
    resetCalls(mockDraftGenerationService);

    buildNotification$.next(undefined);
    verify(mockDraftGenerationService.getBuildHistory('targetProjectId')).once();
    expect(component.isLatestBuildCompleted).toBe(true);
    flush();
  }));

  it('should handle build is finishing', fakeAsync(() => {
    buildProgress$.next({ state: BuildStates.Finishing } as BuildDto);
    const testProjectDoc: SFProjectProfileDoc = {
      data: createTestProjectProfile()
    } as SFProjectProfileDoc;
    when(mockDraftGenerationService.getGeneratedDraftHistory(anything(), anything(), anything())).thenReturn(
      of(draftHistory)
    );
    when(mockActivatedProjectService.changes$).thenReturn(of(testProjectDoc));
    spyOn<any>(component, 'getTargetOps').and.returnValue(of(targetDelta.ops!));

    fixture.detectChanges();
    tick(EDITOR_READY_TIMEOUT);

    verify(mockDraftHandlingService.getBookDraft(anything(), anything())).never();
    expect(component.draftCheckState).toEqual('draft-unknown');
    expect(component.draftText).not.toBeUndefined();

    buildProgress$.next({ state: BuildStates.Completed } as BuildDto);
    fixture.detectChanges();
    tick(EDITOR_READY_TIMEOUT);

    verify(mockDraftHandlingService.getBookDraft(anything(), anything())).once();
    expect(component.draftCheckState).toEqual('draft-present');
    expect(component.draftText).not.toBeUndefined();
    flush();
  }));

  it('should populate draft text correctly and then handle going offline/online', fakeAsync(() => {
    const testProjectDoc: SFProjectProfileDoc = {
      data: createTestProjectProfile()
    } as SFProjectProfileDoc;

    when(mockActivatedProjectService.changes$).thenReturn(of(testProjectDoc));
    when(mockDraftGenerationService.getGeneratedDraftHistory(anything(), anything(), anything())).thenReturn(
      of(draftHistory)
    );
    spyOn<any>(component, 'getTargetOps').and.returnValue(of(targetDelta.ops!));

    testOnlineStatus.setIsOnline(false);
    fixture.detectChanges();
    tick(EDITOR_READY_TIMEOUT);
    expect(component.draftCheckState).toEqual('draft-unknown');

    testOnlineStatus.setIsOnline(true);
    tick(EDITOR_READY_TIMEOUT);
    expect(component.draftCheckState).toEqual('draft-present');
    expect(component.draftText.editor!.getContents().ops).toEqual(draftDelta.ops);

    testOnlineStatus.setIsOnline(false);
    fixture.detectChanges();
    expect(component.draftCheckState).toEqual('draft-present'); // Display if already fetched

    testOnlineStatus.setIsOnline(true);
    tick(EDITOR_READY_TIMEOUT);
    fixture.detectChanges();
    expect(component.draftCheckState).toEqual('draft-present');
    expect(component.draftText.editor!.getContents().ops).toEqual(draftDelta.ops);

    fixture.detectChanges();
    tick(EDITOR_READY_TIMEOUT);
    flush();
  }));

  it('should return ops and update the editor', fakeAsync(() => {
    const testProjectDoc: SFProjectProfileDoc = {
      data: createTestProjectProfile()
    } as SFProjectProfileDoc;
    when(mockDraftGenerationService.getGeneratedDraftHistory(anything(), anything(), anything())).thenReturn(
      of(draftHistory)
    );
    when(mockActivatedProjectService.changes$).thenReturn(of(testProjectDoc));
    spyOn<any>(component, 'getTargetOps').and.returnValue(of(targetDelta.ops!));

    fixture.detectChanges();
    tick(EDITOR_READY_TIMEOUT);

    verify(mockDraftHandlingService.getBookDraft(anything(), anything())).once();
    expect(component.draftCheckState).toEqual('draft-present');
    expect(component.draftText.editor!.getContents().ops).toEqual(draftDelta.ops);
    flush();
  }));

  it('should get book draft when changing chapter and book', fakeAsync(() => {
    const testProjectDoc: SFProjectProfileDoc = {
      data: createTestProjectProfile()
    } as SFProjectProfileDoc;
    when(mockDraftGenerationService.getGeneratedDraftHistory(anything(), anything(), anything())).thenReturn(
      of(draftHistory)
    );
    when(mockActivatedProjectService.changes$).thenReturn(of(testProjectDoc));
    spyOn<any>(component, 'getTargetOps').and.returnValue(of(targetDelta.ops!));

    // Initial load fetches draft for current selection.
    fixture.detectChanges();
    tick(EDITOR_READY_TIMEOUT);
    expect(component.bookNum).toBe(1);
    verify(mockDraftHandlingService.getBookDraft(anything(), anything())).once();

    // Changing chapter triggers another draft retrieval call.
    component.chapter = 2;
    component.ngOnChanges();
    fixture.detectChanges();
    tick(EDITOR_READY_TIMEOUT);
    verify(mockDraftHandlingService.getBookDraft(anything(), anything())).twice();

    // Changing book triggers one more draft retrieval call.
    component.bookNum = 2;
    component.chapter = 1;
    component.ngOnChanges();
    fixture.detectChanges();
    tick(EDITOR_READY_TIMEOUT);
    verify(mockDraftHandlingService.getBookDraft(anything(), anything())).thrice();
    flush();
  }));

  it('should support a timestamp earlier than the oldest draft', fakeAsync(() => {
    const testProjectDoc: SFProjectProfileDoc = {
      data: createTestProjectProfile()
    } as SFProjectProfileDoc;
    when(mockDraftGenerationService.getGeneratedDraftHistory(anything(), anything(), anything())).thenReturn(
      of(draftHistory)
    );
    when(mockActivatedProjectService.changes$).thenReturn(of(testProjectDoc));
    spyOn<any>(component, 'getTargetOps').and.returnValue(of(targetDelta.ops!));

    // Set the date to a time before the earliest draft
    fixture.componentInstance.timestamp = new Date('2024-03-22T03:02:01Z');

    // SUT
    fixture.detectChanges();
    tick(EDITOR_READY_TIMEOUT);

    verify(mockDraftHandlingService.getBookDraft(anything(), anything())).once();
    expect(component.draftCheckState).toEqual('draft-present');
    expect(component.draftText.editor!.getContents().ops).toEqual(draftDelta.ops);
    flush();
  }));

  it('should support a timestamp close to the oldest draft', fakeAsync(() => {
    const testProjectDoc: SFProjectProfileDoc = {
      data: createTestProjectProfile()
    } as SFProjectProfileDoc;
    when(mockDraftGenerationService.getGeneratedDraftHistory(anything(), anything(), anything())).thenReturn(
      of(draftHistory)
    );
    when(mockActivatedProjectService.changes$).thenReturn(of(testProjectDoc));
    spyOn<any>(component, 'getTargetOps').and.returnValue(of(targetDelta.ops!));

    // Set the date to a time just before the earliest draft
    // This will account for the delay in storing the draft
    const timestamp = new Date(draftHistory[0].timestamp);
    timestamp.setMinutes(timestamp.getMinutes() - 10);
    fixture.componentInstance.timestamp = timestamp;

    // SUT
    fixture.detectChanges();
    tick(EDITOR_READY_TIMEOUT);

    verify(mockDraftHandlingService.getBookDraft(anything(), anything())).once();
    expect(component.draftCheckState).toEqual('draft-present');
    expect(component.draftText.editor!.getContents().ops).toEqual(draftDelta.ops);
    flush();
  }));

  it('should show previous draft when history is enabled and not timestamp is provided', fakeAsync(() => {
    const testProjectDoc: SFProjectProfileDoc = {
      data: createTestProjectProfile()
    } as SFProjectProfileDoc;
    when(mockDraftGenerationService.getGeneratedDraftHistory(anything(), anything(), anything())).thenReturn(
      of(draftHistory)
    );
    when(mockActivatedProjectService.changes$).thenReturn(of(testProjectDoc));
    spyOn<any>(component, 'getTargetOps').and.returnValue(of(targetDelta.ops!));

    // SUT
    fixture.detectChanges();
    tick(EDITOR_READY_TIMEOUT);

    verify(mockDraftHandlingService.getBookDraft(anything(), anything())).once();
    expect(component.draftCheckState).toEqual('draft-present');
    expect(component.draftText.editor!.getContents().ops).toEqual(draftDelta.ops);
    flush();
  }));

  it('should show draft empty with dropdown when current draft empty with previous drafts available', fakeAsync(() => {
    const testProjectDoc: SFProjectProfileDoc = {
      data: createTestProjectProfile()
    } as SFProjectProfileDoc;
    when(mockDraftGenerationService.getGeneratedDraftHistory(anything(), anything(), anything())).thenReturn(
      of(draftHistory)
    );
    when(mockActivatedProjectService.changes$).thenReturn(of(testProjectDoc));
    spyOn<any>(component, 'getTargetOps').and.returnValue(of(targetDelta.ops!));
    when(mockDraftHandlingService.getBookDraft(anything(), anything())).thenResolve(emptyBookDraftByChapters);
    when(mockDraftHandlingService.opsHaveContent(anything())).thenReturn(false);

    // SUT
    fixture.detectChanges();
    tick(EDITOR_READY_TIMEOUT);

    verify(mockDraftHandlingService.getBookDraft(anything(), anything())).once();
    expect(component.draftCheckState).toEqual('draft-empty');
    expect(component.canApplyDraft).toBe(false);
    expect(component.canSelectDraft).toBe(true);
    expect(component.hasDraftToApply).toBe(false);
    flush();
  }));

  it('should show draft empty without dropdown when current draft empty and no previous drafts', fakeAsync(() => {
    const testProjectDoc: SFProjectProfileDoc = {
      data: createTestProjectProfile()
    } as SFProjectProfileDoc;
    when(mockDraftGenerationService.getGeneratedDraftHistory(anything(), anything(), anything())).thenReturn(
      of(draftHistory.slice(0, 1))
    );
    when(mockActivatedProjectService.changes$).thenReturn(of(testProjectDoc));
    spyOn<any>(component, 'getTargetOps').and.returnValue(of(targetDelta.ops!));
    when(mockDraftHandlingService.opsHaveContent(anything())).thenReturn(false);

    // SUT
    fixture.detectChanges();
    tick(EDITOR_READY_TIMEOUT);

    verify(mockDraftHandlingService.getBookDraft(anything(), anything())).once();
    expect(component.draftCheckState).toEqual('draft-empty');
    expect(component.canApplyDraft).toBe(false);
    expect(component.canSelectDraft).toBe(false);
    expect(component.hasDraftToApply).toBe(false);
    flush();
  }));

  it('should set editor to empty state when no revision', fakeAsync(() => {
    const testProjectDoc: SFProjectProfileDoc = {
      data: createTestProjectProfile()
    } as SFProjectProfileDoc;
    when(mockDraftGenerationService.getGeneratedDraftHistory(anything(), anything(), anything())).thenReturn(of([]));
    when(mockActivatedProjectService.changes$).thenReturn(of(testProjectDoc));
    spyOn<any>(component, 'getTargetOps').and.returnValue(of(targetDelta.ops!));

    fixture.detectChanges();
    tick(EDITOR_READY_TIMEOUT);

    verify(mockDraftHandlingService.getBookDraft(anything(), anything())).never();
    expect(component.draftCheckState).toEqual('draft-empty');
    flush();
  }));

  it('should return ops and update the editor when the selected revision changes', fakeAsync(() => {
    const testProjectDoc: SFProjectProfileDoc = {
      data: createTestProjectProfile()
    } as SFProjectProfileDoc;
    when(mockDraftGenerationService.getGeneratedDraftHistory(anything(), anything(), anything())).thenReturn(
      of(draftHistory)
    );
    when(mockActivatedProjectService.changes$).thenReturn(of(testProjectDoc));
    spyOn<any>(component, 'getTargetOps').and.returnValue(of(targetDelta.ops!));

    fixture.detectChanges();
    tick(EDITOR_READY_TIMEOUT);

    // SUT
    component.onSelectionChanged({ value: draftHistory[1] } as MatSelectChange);

    fixture.detectChanges();
    tick(EDITOR_READY_TIMEOUT);

    verify(mockDraftHandlingService.getBookDraft(anything(), anything())).twice();
    expect(component.draftCheckState).toEqual('draft-present');
    expect(component.draftText.editor!.getContents().ops).toEqual(draftDelta.ops);
    flush();
  }));

  it('should show the low confidence warning if selected revision has low confidence', fakeAsync(() => {
    const testProjectDoc: SFProjectProfileDoc = {
      data: createTestProjectProfile()
    } as SFProjectProfileDoc;
    when(mockDraftGenerationService.getGeneratedDraftHistory(anything(), anything(), anything())).thenReturn(
      of(draftHistory)
    );
    when(mockDraftGenerationService.getBuildHistory(anything())).thenReturn(
      of([
        {
          state: BuildStates.Completed,
          additionalInfo: { dateFinished: draftHistory[0].timestamp },
          executionData: {
            diagnostics: [
              { code: ServalDiagnosticCode.LowConfidence, data: { bookId: 'EXO' } } as Partial<ServalBuildDiagnostic>
            ]
          }
        } as BuildDto,
        {
          state: BuildStates.Completed,
          additionalInfo: { dateFinished: draftHistory[1].timestamp },
          executionData: {
            diagnostics: [
              { code: ServalDiagnosticCode.LowConfidence, data: { bookId: 'GEN' } } as Partial<ServalBuildDiagnostic>
            ]
          }
        } as BuildDto
      ])
    );
    when(mockActivatedProjectService.changes$).thenReturn(of(testProjectDoc));
    spyOn<any>(component, 'getTargetOps').and.returnValue(of(targetDelta.ops!));

    // SUT 1
    // The first item in the dropdown is selected by default
    // hasLowConfidence is false as we are looking at Genesis, but the diagnostic is for Exodus
    fixture.detectChanges();
    tick(EDITOR_READY_TIMEOUT);
    expect(component.hasLowConfidence).toBeFalse();

    // SUT 2
    // Select the second item in the dropdown
    // hasLowConfidence is true as we are looking at Genesis, and the diagnostic is for Genesis
    component.onSelectionChanged({ value: draftHistory[1] } as MatSelectChange);
    fixture.detectChanges();
    tick(EDITOR_READY_TIMEOUT);
    expect(component.hasLowConfidence).toBeTrue();

    // SUT 3
    // Select the first item in the dropdown again
    // hasLowConfidence is false as we are looking at Genesis, but the diagnostic is for Exodus
    component.onSelectionChanged({ value: draftHistory[0] } as MatSelectChange);
    fixture.detectChanges();
    tick(EDITOR_READY_TIMEOUT);
    expect(component.hasLowConfidence).toBeFalse();
    flush();
  }));

  it('should show the low confidence warning when the chapter is not in the latest build', fakeAsync(() => {
    const testProjectDoc: SFProjectProfileDoc = {
      data: createTestProjectProfile()
    } as SFProjectProfileDoc;
    // Genesis was drafted by an earlier build, but the latest build drafted a different book
    when(mockSFProjectService.hasDraft(anything(), anything(), anything(), true)).thenReturn(false);
    when(mockDraftGenerationService.getGeneratedDraftHistory(anything(), anything(), anything())).thenReturn(
      of([draftHistory[1]])
    );
    when(mockDraftGenerationService.getBuildHistory(anything())).thenReturn(
      of([
        {
          state: BuildStates.Completed,
          additionalInfo: { dateFinished: draftHistory[1].timestamp },
          executionData: {
            diagnostics: [
              { code: ServalDiagnosticCode.LowConfidence, data: { bookId: 'GEN' } } as Partial<ServalBuildDiagnostic>
            ]
          }
        } as BuildDto,
        {
          state: BuildStates.Completed,
          additionalInfo: { dateFinished: draftHistory[0].timestamp },
          executionData: { diagnostics: [] as ServalBuildDiagnostic[] }
        } as BuildDto
      ])
    );
    when(mockActivatedProjectService.changes$).thenReturn(of(testProjectDoc));
    spyOn<any>(component, 'getTargetOps').and.returnValue(of(targetDelta.ops!));

    fixture.detectChanges();
    tick(EDITOR_READY_TIMEOUT);
    expect(component.doesLatestCompletedHaveDraft).toBeFalse();
    expect(component.hasLowConfidence).toBeTrue();
    flush();
  }));

  it('should say which engine the selected draft was generated with', fakeAsync(() => {
    const testProjectDoc: SFProjectProfileDoc = {
      data: createTestProjectProfile()
    } as SFProjectProfileDoc;
    when(mockI18nService.translateStatic('drafting_engine.name_llm')).thenReturn('Frontier Drafting');
    when(mockDraftGenerationService.getGeneratedDraftHistory(anything(), anything(), anything())).thenReturn(
      of([draftHistory[1]])
    );
    when(mockDraftGenerationService.getBuildHistory(anything())).thenReturn(
      of([
        {
          state: BuildStates.Completed,
          additionalInfo: { dateFinished: draftHistory[1].timestamp, translationEngineType: 'Llm' }
        } as BuildDto
      ])
    );
    when(mockActivatedProjectService.changes$).thenReturn(of(testProjectDoc));
    spyOn<any>(component, 'getTargetOps').and.returnValue(of(targetDelta.ops!));

    fixture.detectChanges();
    tick(EDITOR_READY_TIMEOUT);
    fixture.detectChanges();

    const engineLine: HTMLElement | null = fixture.nativeElement.querySelector('.drafting-engine');
    expect(engineLine?.textContent).toContain('Frontier Drafting');
    flush();
  }));

  it('should not reload the build history when the chapter changes', fakeAsync(() => {
    const testProjectDoc: SFProjectProfileDoc = {
      data: createTestProjectProfile()
    } as SFProjectProfileDoc;
    when(mockDraftGenerationService.getGeneratedDraftHistory(anything(), anything(), anything())).thenReturn(
      of(draftHistory)
    );
    when(mockActivatedProjectService.changes$).thenReturn(of(testProjectDoc));
    spyOn<any>(component, 'getTargetOps').and.returnValue(of(targetDelta.ops!));

    fixture.detectChanges();
    tick(EDITOR_READY_TIMEOUT);
    verify(mockDraftGenerationService.getBuildHistory(anything())).once();

    // SUT
    component.chapter = 2;
    component.ngOnChanges();
    fixture.detectChanges();
    tick(EDITOR_READY_TIMEOUT);

    verify(mockDraftGenerationService.getBuildHistory(anything())).once();
    expect(component.isLatestBuildCompleted).toBe(true);
    flush();
  }));

  describe('applyDraft', () => {
    it('should allow user to apply draft when formatting selected', fakeAsync(() => {
      const testProjectDoc: SFProjectProfileDoc = {
        data: createTestProjectProfile({
          texts: [
            {
              bookNum: 1,
              chapters: [{ number: 1, permissions: { user01: SFProjectRole.ParatextAdministrator } }]
            }
          ],
          translateConfig: {
            draftConfig: {
              usfmConfig: { paragraphFormat: ParagraphBreakFormat.BestGuess, quoteFormat: QuoteFormat.Denormalized }
            }
          }
        })
      } as SFProjectProfileDoc;
      when(mockDraftGenerationService.getGeneratedDraftHistory(anything(), anything(), anything())).thenReturn(
        of(draftHistory)
      );
      when(mockActivatedProjectService.changes$).thenReturn(of(testProjectDoc));
      when(mockDialogService.confirm(anything(), anything())).thenResolve(true);
      when(mockDraftHandlingService.canApplyDraft(anything(), anything(), anything(), anything())).thenReturn(true);
      spyOn<any>(component, 'getTargetOps').and.returnValue(of(targetDelta.ops));

      fixture.detectChanges();
      tick(EDITOR_READY_TIMEOUT);

      expect(component.canApplyDraft).toBe(true);
      flush();
    }));

    it('should show a prompt when applying if the target has content', fakeAsync(() => {
      const testProjectDoc: SFProjectProfileDoc = {
        data: createTestProjectProfile()
      } as SFProjectProfileDoc;
      when(mockDraftGenerationService.getGeneratedDraftHistory(anything(), anything(), anything())).thenReturn(
        of(draftHistory)
      );
      when(mockActivatedProjectService.changes$).thenReturn(of(testProjectDoc));
      when(mockDialogService.confirm(anything(), anything())).thenResolve(true);
      spyOn<any>(component, 'getTargetOps').and.returnValue(of(targetDelta.ops));

      fixture.detectChanges();
      tick(EDITOR_READY_TIMEOUT);

      component.draftText.editor?.setContents(draftDelta);

      component.applyDraft();
      tick(EDITOR_READY_TIMEOUT);

      verify(mockDialogService.confirm(anything(), anything())).once();
      expect(component.isDraftApplied).toBe(true);
      flush();
    }));

    it('should not show a prompt when applying if the target has no content', fakeAsync(() => {
      const testProjectDoc: SFProjectProfileDoc = {
        data: createTestProjectProfile()
      } as SFProjectProfileDoc;
      when(mockDraftGenerationService.getGeneratedDraftHistory(anything(), anything(), anything())).thenReturn(
        of(draftHistory)
      );
      when(mockActivatedProjectService.changes$).thenReturn(of(testProjectDoc));
      spyOn<any>(component, 'getTargetOps').and.returnValue(of([]));

      fixture.detectChanges();
      tick(EDITOR_READY_TIMEOUT);

      component.draftText.editor?.setContents(draftDelta);

      component.applyDraft();
      tick(EDITOR_READY_TIMEOUT);

      verify(mockDialogService.confirm(anything(), anything())).never();
      expect(component.isDraftApplied).toBe(true);
      flush();
    }));

    it('should throw error if there is no draft', fakeAsync(() => {
      component.applyDraft().catch(e => {
        expect(e).toEqual(new Error('No draft to apply.'));
      });
      flush();
    }));

    it('should apply draft using draft viewer service', fakeAsync(() => {
      const testProjectDoc: SFProjectProfileDoc = {
        data: createTestProjectProfile()
      } as SFProjectProfileDoc;
      when(mockDraftGenerationService.getGeneratedDraftHistory(anything(), anything(), anything())).thenReturn(
        of(draftHistory)
      );
      when(mockActivatedProjectService.changes$).thenReturn(of(testProjectDoc));
      when(mockDialogService.confirm(anything(), anything())).thenResolve(true);
      spyOn<any>(component, 'getTargetOps').and.returnValue(of(targetDelta.ops));

      fixture.detectChanges();
      tick(EDITOR_READY_TIMEOUT);

      component.draftText.editor?.setContents(draftDelta);

      component.applyDraft();
      tick();

      expect(draftDelta.ops).toEqual(component['draftDelta']!.ops);
      verify(
        mockSFProjectService.onlineApplyPreTranslationToProject(
          component.textDocId!.projectId,
          Canon.bookNumberToId(component.textDocId!.bookNum) + ' ' + component.textDocId!.chapterNum,
          component.textDocId!.projectId,
          anything()
        )
      ).once();
      expect(component.isDraftApplied).toBe(true);
      flush();
    }));

    it('should prevent navigation from when the user applies the draft until it has finished applying', fakeAsync(() => {
      const env = new ApplyDraftTestEnvironment();
      expect(env.applyButton.disabled).toBe(false);

      // SUT
      void component.applyDraft();
      tick();
      fixture.detectChanges();

      expect(env.applyInProgress).toBe(true);
      expect(env.applyButton.disabled).toBe(true);
      env.startListening();
      env.progress$.next(env.inProgress);
      tick();
      expect(env.applyInProgress).toBe(true);
      env.progress$.next(env.successful);
      tick();
      fixture.detectChanges();
      expect(env.applyInProgress).toBe(false);
      expect(env.applyButton.disabled).toBe(false);
      expect(component.userAppliedDraft).toBe(true);
      flush();
    }));

    it('should prevent navigation and changing the draft when the draft reloads while applying', fakeAsync(() => {
      const env = new ApplyDraftTestEnvironment();
      void component.applyDraft();
      env.startListening();
      fixture.detectChanges();
      expect(env.revisionSelect.disabled).toBe(true);
      const reloads: (() => void)[] = [
        () => env.targetOps$.next(targetDelta.ops!),
        () => env.projectChanges$.next({ data: createTestProjectProfile() } as SFProjectProfileDoc),
        () => component.onSelectionChanged({ value: draftHistory[1] } as MatSelectChange),
        () => buildProgress$.next({ state: BuildStates.Completed } as BuildDto)
      ];

      for (const reload of reloads) {
        // SUT
        reload();
        tick(EDITOR_READY_TIMEOUT);
        fixture.detectChanges();

        expect(component.draftCheckState).toEqual('draft-present');
        expect(env.applyInProgress).toBe(true);
        expect(env.applyButton.disabled).toBe(true);
        expect(env.revisionSelect.disabled).toBe(true);
        expect(env.progressBar).not.toBeNull();
      }

      env.progress$.next(env.successful);
      tick();
      fixture.detectChanges();
      expect(env.applyInProgress).toBe(false);
      expect(env.applyButton.disabled).toBe(false);
      expect(env.revisionSelect.disabled).toBe(false);
      expect(env.progressBar).toBeNull();
      expect(component.userAppliedDraft).toBe(true);
      flush();
    }));

    it('should ask the server whether the draft has been applied if the final notification is missed', fakeAsync(() => {
      const env = new ApplyDraftTestEnvironment();
      when(mockSFProjectService.onlineGetApplyPreTranslationStatus('job01'))
        .thenResolve({ finished: false, applied: [], failures: [] })
        .thenReject(new CommandError(CommandErrorCode.Other, '504 Gateway Timeout'))
        .thenResolve({ finished: true, state: env.successful, applied: ['GEN 1'], failures: [] });
      void component.applyDraft();
      env.startListening();

      // SUT 1: the job is running, and then its status cannot be retrieved
      tick(APPLY_STATUS_CHECK_INTERVAL_MS * 2);
      expect(env.applyInProgress).toBe(true);

      // SUT 2: the job has finished
      tick(APPLY_STATUS_CHECK_INTERVAL_MS);
      expect(env.applyInProgress).toBe(false);
      expect(component.userAppliedDraft).toBe(true);

      // The server is not asked again
      tick(APPLY_STATUS_CHECK_INTERVAL_MS);
      verify(mockSFProjectService.onlineGetApplyPreTranslationStatus('job01')).times(3);
      flush();
    }));

    it('should not show progress if the draft finishes applying before the request returns', fakeAsync(() => {
      const env = new ApplyDraftTestEnvironment();
      let resolveRequest: (jobId: string) => void = () => {};
      when(
        mockSFProjectService.onlineApplyPreTranslationToProject(anything(), anything(), anything(), anything())
      ).thenReturn(new Promise<string>(resolve => (resolveRequest = resolve)));
      void component.applyDraft();
      env.startListening();
      env.progress$.next(env.successful);

      // SUT
      resolveRequest('job01');
      tick();

      expect(component.isApplyingDraft).toBe(false);
      expect(component.userAppliedDraft).toBe(true);
      flush();
    }));

    it('should allow navigation and applying again if the connection for notifications fails', fakeAsync(() => {
      const env = new ApplyDraftTestEnvironment();
      const error = new Error('Negotiation failed');
      when(mockDraftNotificationService.whenListening('targetProjectId')).thenReject(error);

      // SUT
      void component.applyDraft();
      // A failed connection makes draftApplyProgress$ error as well as whenListening reject. The error comes first,
      // because the component subscribes to draftApplyProgress$ first. If it were unhandled, tick() would throw it.
      env.progress$.error(error);
      tick();
      fixture.detectChanges();

      expect(env.applyInProgress).toBe(false);
      expect(env.applyButton.disabled).toBe(false);
      verify(mockNoticeService.showError(anything())).once();
      verify(
        mockSFProjectService.onlineApplyPreTranslationToProject(anything(), anything(), anything(), anything())
      ).never();
      flush();
    }));

    it('should allow navigation if the draft tab is closed while applying', fakeAsync(() => {
      const env = new ApplyDraftTestEnvironment();
      void component.applyDraft();
      tick();
      expect(env.applyInProgress).toBe(true);

      // SUT
      fixture.destroy();
      tick();

      expect(env.applyInProgress).toBe(false);
      flush();
    }));

    it('should keep applying the original draft if the browser navigates to another chapter', fakeAsync(() => {
      const env = new ApplyDraftTestEnvironment();
      void component.applyDraft();
      env.goToChapter(2);
      expect(component.draftCheckState).toEqual('draft-empty');
      expect(component.selectedRevision).toEqual(draftHistory[1]);

      // SUT
      env.startListening();

      verify(
        mockSFProjectService.onlineApplyPreTranslationToProject(
          'targetProjectId',
          'GEN 1',
          'targetProjectId',
          deepEqual(new Date(draftHistory[0].timestamp))
        )
      ).once();
      env.progress$.next(env.inProgress);
      tick();
      expect(component.draftCheckState).toEqual('draft-empty');
      // Another draft cannot be applied until this one has finished, as notifications do not say which one they are for
      expect(env.applyInProgress).toBe(true);
      env.progress$.next(env.successful);
      tick();
      expect(component.draftCheckState).toEqual('draft-empty');
      expect(component.userAppliedDraft).toBe(false);
      expect(env.applyInProgress).toBe(false);
      flush();
    }));

    it('should not change the state of another chapter if the request fails', fakeAsync(() => {
      const env = new ApplyDraftTestEnvironment();
      when(
        mockSFProjectService.onlineApplyPreTranslationToProject(anything(), anything(), anything(), anything())
      ).thenReject(new CommandError(CommandErrorCode.Forbidden, 'No Permission'));
      void component.applyDraft();
      env.goToChapter(2);

      // SUT
      env.startListening();

      expect(component.draftCheckState).toEqual('draft-empty');
      verify(mockNoticeService.showError(anything())).once();
      flush();
    }));

    it('should show snackbar if applying a draft fails', fakeAsync(() => {
      const testProjectDoc: SFProjectProfileDoc = {
        data: createTestProjectProfile()
      } as SFProjectProfileDoc;
      when(mockDraftGenerationService.getGeneratedDraftHistory(anything(), anything(), anything())).thenReturn(
        of(draftHistory)
      );
      when(mockActivatedProjectService.changes$).thenReturn(of(testProjectDoc));
      when(mockDialogService.confirm(anything(), anything())).thenResolve(true);
      spyOn<any>(component, 'getTargetOps').and.returnValue(of(targetDelta.ops));
      fixture.detectChanges();
      tick(EDITOR_READY_TIMEOUT);

      // Does not report permission issues to bugsnag
      when(
        mockSFProjectService.onlineApplyPreTranslationToProject(anything(), anything(), anything(), anything())
      ).thenReject(new CommandError(CommandErrorCode.Forbidden, 'No Permission'));
      component.applyDraft();
      tick();
      verify(
        mockSFProjectService.onlineApplyPreTranslationToProject(
          component.textDocId!.projectId,
          Canon.bookNumberToId(component.textDocId!.bookNum) + ' ' + component.textDocId!.chapterNum,
          component.textDocId!.projectId,
          anything()
        )
      ).once();
      verify(mockNoticeService.showError(anything())).once();
      verify(mockErrorReportingService.silentError(anything())).never();
      expect(component.isDraftApplied).toBe(false);

      // Reset calls for next test
      resetCalls(mockSFProjectService);
      resetCalls(mockNoticeService);

      // Does not report network related issues to bugsnag
      when(
        mockSFProjectService.onlineApplyPreTranslationToProject(anything(), anything(), anything(), anything())
      ).thenReject(new CommandError(CommandErrorCode.Other, '504 Gateway Timeout'));
      component.applyDraft();
      tick();
      verify(
        mockSFProjectService.onlineApplyPreTranslationToProject(
          component.textDocId!.projectId,
          Canon.bookNumberToId(component.textDocId!.bookNum) + ' ' + component.textDocId!.chapterNum,
          component.textDocId!.projectId,
          anything()
        )
      ).once();
      verify(mockNoticeService.showError(anything())).once();
      verify(mockErrorReportingService.silentError(anything())).never();
      expect(component.isDraftApplied).toBe(false);

      // Reset calls for next test
      resetCalls(mockSFProjectService);
      resetCalls(mockNoticeService);

      // Reports to bugsnag if error is not network related
      when(
        mockSFProjectService.onlineApplyPreTranslationToProject(anything(), anything(), anything(), anything())
      ).thenReject(new CommandError(CommandErrorCode.Other, 'Unknown error'));
      component.applyDraft();
      tick();
      verify(
        mockSFProjectService.onlineApplyPreTranslationToProject(
          component.textDocId!.projectId,
          Canon.bookNumberToId(component.textDocId!.bookNum) + ' ' + component.textDocId!.chapterNum,
          component.textDocId!.projectId,
          anything()
        )
      ).once();
      verify(mockNoticeService.showError(anything())).once();
      verify(mockErrorReportingService.silentError(anything(), anything())).once();
      expect(component.isDraftApplied).toBe(false);
      flush();
    }));

    /**
     * Displays chapter 1, which has a draft that can be applied. Chapter 2 has no draft. Tests control when the
     * connection starts listening, and when notifications arrive.
     */
    class ApplyDraftTestEnvironment {
      readonly progress$ = new Subject<DraftApplyState>();
      readonly targetOps$ = new BehaviorSubject<DeltaOperation[]>([]);
      readonly projectChanges$ = new BehaviorSubject({ data: createTestProjectProfile() } as SFProjectProfileDoc);
      readonly inProgress: DraftApplyState = {
        bookNum: 1,
        chapterNum: 0,
        totalChapters: 1,
        status: DraftApplyStatus.InProgress
      };
      readonly successful: DraftApplyState = {
        bookNum: 0,
        chapterNum: 0,
        totalChapters: 0,
        status: DraftApplyStatus.Successful
      };
      applyInProgress = false;
      private resolveListening: () => void = () => {};

      constructor() {
        component.applyInProgress.subscribe(applyInProgress => (this.applyInProgress = applyInProgress));
        when(mockActivatedProjectService.changes$).thenReturn(this.projectChanges$);
        when(mockDraftGenerationService.getGeneratedDraftHistory(anything(), anything(), 1)).thenReturn(
          of(draftHistory)
        );
        when(mockDraftGenerationService.getGeneratedDraftHistory(anything(), anything(), 2)).thenReturn(
          of([draftHistory[1]])
        );
        // The next chapter has a revision, because the book was drafted, but the draft has no content for the chapter
        when(mockDraftHandlingService.getBookDraft(anything(), anything())).thenResolve(
          new Map<string, any[]>([
            ['1', draftDelta.ops],
            ['2', []]
          ])
        );
        when(mockDraftHandlingService.opsHaveContent(anything())).thenCall((ops: unknown[]) => ops.length > 0);
        when(mockDraftHandlingService.canApplyDraft(anything(), anything(), anything(), anything())).thenReturn(true);
        // Like the real service, complete once the draft has finished applying
        when(mockDraftNotificationService.draftApplyProgress$('targetProjectId')).thenReturn(
          this.progress$.pipe(takeWhile(state => state !== this.successful, true))
        );
        when(mockDraftNotificationService.whenListening('targetProjectId')).thenReturn(
          new Promise<void>(resolve => (this.resolveListening = resolve))
        );
        when(
          mockSFProjectService.onlineApplyPreTranslationToProject(anything(), anything(), anything(), anything())
        ).thenResolve('job01');
        spyOn<any>(component, 'getTargetOps').and.returnValue(this.targetOps$);
        resetCalls(mockSFProjectService);
        resetCalls(mockNoticeService);

        fixture.detectChanges();
        tick(EDITOR_READY_TIMEOUT);
        fixture.detectChanges();
      }

      get applyButton(): HTMLButtonElement {
        return fixture.nativeElement.querySelector('.apply-draft-button-container button[color="primary"]');
      }

      get revisionSelect(): MatSelect {
        return fixture.debugElement.query(By.directive(MatSelect)).componentInstance;
      }

      get progressBar(): HTMLElement | null {
        return fixture.nativeElement.querySelector('mat-progress-bar');
      }

      startListening(): void {
        this.resolveListening();
        tick();
      }

      goToChapter(chapter: number): void {
        component.chapter = chapter;
        component.ngOnChanges();
        tick(EDITOR_READY_TIMEOUT);
        fixture.detectChanges();
      }
    }
  });

  describe('canConfigureFormatting', () => {
    beforeEach(() => {
      when(mockDraftGenerationService.getGeneratedDraftHistory(anything(), anything(), anything())).thenReturn(
        of(draftHistory)
      );
      spyOn<any>(component, 'getTargetOps').and.returnValue(of(targetDelta.ops));
    });

    it('should be true when latest build has draft and selected revision is latest', fakeAsync(() => {
      const testProjectDoc: SFProjectProfileDoc = {
        data: createTestProjectProfile({
          texts: [
            {
              bookNum: 1,
              chapters: [{ number: 1, permissions: { user01: SFProjectRole.ParatextAdministrator } }]
            }
          ]
        })
      } as SFProjectProfileDoc;
      when(mockActivatedProjectService.projectDoc$).thenReturn(of(testProjectDoc));
      when(mockActivatedProjectService.changes$).thenReturn(of(testProjectDoc));

      when(mockDraftGenerationService.getBuildHistory(anything())).thenReturn(
        of([{ state: BuildStates.Completed } as BuildDto])
      );
      fixture.detectChanges();
      tick(EDITOR_READY_TIMEOUT);

      expect(component.isSelectedDraftLatest).toBe(true);
      expect(component.canConfigureFormatting).toBe(true);
      flush();
    }));

    it('should be false when selected revision is not the latest', fakeAsync(() => {
      const testProjectDoc: SFProjectProfileDoc = {
        data: createTestProjectProfile({
          texts: [
            {
              bookNum: 1,
              chapters: [{ number: 1, permissions: { user01: SFProjectRole.ParatextAdministrator } }]
            }
          ]
        })
      } as SFProjectProfileDoc;
      when(mockActivatedProjectService.projectDoc$).thenReturn(of(testProjectDoc));
      when(mockActivatedProjectService.changes$).thenReturn(of(testProjectDoc));

      when(mockDraftGenerationService.getBuildHistory(anything())).thenReturn(
        of([{ state: BuildStates.Completed } as BuildDto])
      );
      fixture.detectChanges();
      tick(EDITOR_READY_TIMEOUT);
      expect(component.canConfigureFormatting).toBe(true);

      // Select earlier revision
      component.onSelectionChanged({ value: draftHistory[1] } as MatSelectChange);
      fixture.detectChanges();
      tick(EDITOR_READY_TIMEOUT);

      expect(component.isSelectedDraftLatest).toBe(false);
      expect(component.canConfigureFormatting).toBe(false);
      flush();
    }));

    it('should be false when latest build does not have a draft', fakeAsync(() => {
      const testProjectDoc: SFProjectProfileDoc = {
        data: createTestProjectProfile({
          texts: [
            {
              bookNum: 1,
              chapters: [{ number: 1, permissions: { user01: SFProjectRole.ParatextAdministrator } }]
            }
          ]
        })
      } as SFProjectProfileDoc;
      when(mockActivatedProjectService.projectDoc$).thenReturn(of(testProjectDoc));
      when(mockActivatedProjectService.changes$).thenReturn(of(testProjectDoc));
      when(mockSFProjectService.hasDraft(anything(), anything(), anything(), anything())).thenReturn(false);

      when(mockDraftGenerationService.getBuildHistory(anything())).thenReturn(
        of([{ state: BuildStates.Completed } as BuildDto])
      );
      fixture.detectChanges();
      tick(EDITOR_READY_TIMEOUT);
      tick();
      expect(component.isSelectedDraftLatest).toBe(true);
      expect(component.canConfigureFormatting).toBe(false);
      verify(mockSFProjectService.hasDraft(anything(), anything(), anything(), anything())).atLeast(1);
      flush();
    }));

    it('should be false when latest build is canceled even if draft exists and selected revision is the latest', fakeAsync(() => {
      const testProjectDoc: SFProjectProfileDoc = {
        data: createTestProjectProfile({
          texts: [
            {
              bookNum: 1,
              chapters: [{ number: 1, permissions: { user01: SFProjectRole.ParatextAdministrator } }]
            }
          ]
        })
      } as SFProjectProfileDoc;
      when(mockDraftGenerationService.getBuildHistory(anything())).thenReturn(
        of([{ state: BuildStates.Canceled } as BuildDto])
      );
      when(mockActivatedProjectService.projectDoc$).thenReturn(of(testProjectDoc));
      when(mockActivatedProjectService.changes$).thenReturn(of(testProjectDoc));

      fixture.detectChanges();
      tick(EDITOR_READY_TIMEOUT);

      expect(component.isSelectedDraftLatest).toBe(true);
      expect(component.doesLatestCompletedHaveDraft).toBe(true);
      expect(component.canConfigureFormatting).toBe(false);
      flush();
    }));
  });

  describe('getLocalizedBookChapter', () => {
    it('should return an empty string if bookNum or chapter is undefined', () => {
      component.bookNum = undefined;
      component.chapter = 1;
      expect(component['getLocalizedBookChapter']()).toEqual('');

      component.bookNum = 1;
      component.chapter = undefined;
      expect(component['getLocalizedBookChapter']()).toEqual('');
    });

    it('should return a localized book and chapter if both are not null', () => {
      when(mockI18nService.localizeBookChapter(1, 1)).thenReturn('Localized Book 1');
      component.bookNum = 1;
      component.chapter = 1;
      expect(component['getLocalizedBookChapter']()).toEqual('Localized Book 1');
    });
  });
});

const draftDelta = new Delta([
  {
    attributes: {
      segment: 'verse_1_1',
      'para-contents': true
    },
    insert: 'Draft verse 1. '
  },
  {
    attributes: {
      segment: 'verse_1_2',
      'para-contents': true
    },
    insert: 'Draft verse 2. '
  },
  {
    attributes: {
      segment: 'verse_1_3',
      'para-contents': true
    },
    insert: 'Draft verse 3. '
  },
  {
    insert: '\n',
    attributes: {
      para: {
        style: 'p'
      }
    }
  }
]);

const bookDraftByChapters = new Map<string, any[]>([
  ['1', draftDelta.ops],
  ['2', draftDelta.ops]
]);

const emptyDraftDelta = new Delta([
  {
    attributes: {
      segment: 'id_1'
    },
    insert: 'Non-verse content from the template'
  },
  {
    insert: '\n',
    attributes: {
      book: {
        code: '2JN',
        style: 'id'
      }
    }
  },
  {
    attributes: {
      segment: 'p_1',
      'para-contents': true
    },
    insert: 'More non-verse content from the template'
  },
  {
    insert: {
      verse: {
        number: '1',
        style: 'v'
      }
    }
  },
  {
    insert: '\n',
    attributes: {
      para: {
        style: 'p'
      }
    }
  }
]);

const emptyBookDraftByChapters = new Map<string, any[]>([['1', emptyDraftDelta.ops]]);

const draftHistory: Revision[] = [
  { source: 'Draft', timestamp: '2025-03-25T01:02:03Z' },
  { source: 'Draft', timestamp: '2025-03-22T03:02:01Z' }
];

const targetDelta = new Delta([
  {
    attributes: {
      segment: 'verse_1_1',
      'para-contents': true
    },
    insert: 'Existing verse 1. '
  },
  {
    attributes: {
      segment: 'verse_1_2',
      'para-contents': true
    },
    insert: 'Existing verse 2. '
  },
  {
    attributes: {
      segment: 'verse_1_3',
      'para-contents': true
    },
    insert: { blank: true }
  },
  {
    insert: '\n',
    attributes: {
      para: {
        style: 'p'
      }
    }
  }
]);
