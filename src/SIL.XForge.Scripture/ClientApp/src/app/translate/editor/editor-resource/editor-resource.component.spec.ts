import { ComponentFixture, fakeAsync, TestBed, tick } from '@angular/core/testing';
import { QuillService } from 'ngx-quill';
import { createTestUser } from 'realtime-server/lib/esm/common/models/user-test-data';
import { createTestProjectProfile } from 'realtime-server/lib/esm/scriptureforge/models/sf-project-test-data';
import * as RichText from 'rich-text';
import { firstValueFrom, ReplaySubject } from 'rxjs';
import { anything, mock, verify, when } from 'ts-mockito';
import { DialogService } from 'xforge-common/dialog.service';
import { FontService } from 'xforge-common/font.service';
import { UserDoc } from 'xforge-common/models/user-doc';
import { provideTestOnlineStatus } from 'xforge-common/test-online-status-providers';
import { provideTestRealtime } from 'xforge-common/test-realtime-providers';
import { TestRealtimeService } from 'xforge-common/test-realtime.service';
import { configureTestingModule, getTestTranslocoModule } from 'xforge-common/test-utils';
import { UserService } from 'xforge-common/user.service';
import { SFProjectProfileDoc } from '../../../core/models/sf-project-profile-doc';
import { SF_TYPE_REGISTRY } from '../../../core/models/sf-type-registry';
import { TextDoc, TextDocId } from '../../../core/models/text-doc';
import { SFProjectService } from '../../../core/sf-project.service';
import { CopyrightBannerComponent } from '../../../shared/copyright-banner/copyright-banner.component';
import { getTextDoc } from '../../../shared/test-utils';
import { provideQuillRegistrations } from '../../../shared/text/quill-editor-registration/quill-providers';
import { EDITOR_READY_TIMEOUT } from '../../../shared/text/text.component';
import { EditorResourceComponent } from './editor-resource.component';

describe('EditorResourceComponent', () => {
  let component: EditorResourceComponent;
  let fixture: ComponentFixture<EditorResourceComponent>;
  const mockSFProjectService = mock(SFProjectService);
  const mockFontService = mock(FontService);
  const mockDialogService = mock(DialogService);
  const mockUserService = mock(UserService);
  const projectDoc = {
    id: 'projectId',
    data: createTestProjectProfile()
  } as SFProjectProfileDoc;

  configureTestingModule(() => ({
    providers: [
      provideQuillRegistrations(),
      provideTestOnlineStatus(),
      provideTestRealtime(SF_TYPE_REGISTRY),
      { provide: SFProjectService, useMock: mockSFProjectService },
      { provide: FontService, useMock: mockFontService },
      { provide: DialogService, useMock: mockDialogService },
      { provide: UserService, useMock: mockUserService }
    ],
    imports: [CopyrightBannerComponent, getTestTranslocoModule()]
  }));

  beforeEach(async () => {
    fixture = TestBed.createComponent(EditorResourceComponent);
    component = fixture.componentInstance;
    component.resourceText = { editorCreated: new ReplaySubject<void>(1) } as any;
  });

  afterEach(() => {
    expect(true).toBe(true); // Suppress 'no expectations' warning
  });

  it('should not init when projectId, bookNum, or chapter is undefined', () => {
    component.projectId = undefined;
    component.bookNum = 1;
    component.chapter = 1;
    component['initProjectDetails']();

    component.resourceText.editorCreated.next();
    verify(mockSFProjectService.getProfile(anything())).never();

    component.projectId = 'test';
    component.bookNum = undefined;
    component.inputChanged$.next();
    verify(mockSFProjectService.getProfile(anything())).never();

    component.bookNum = 1;
    component.chapter = undefined;
    component.inputChanged$.next();
    verify(mockSFProjectService.getProfile(anything())).never();
  });

  it('should init when projectId, bookNum, and chapter are defined', fakeAsync(() => {
    const projectId = projectDoc.id;
    component.projectId = projectId;
    component.bookNum = 1;
    component.chapter = 1;
    when(mockSFProjectService.getProfile(projectId)).thenResolve(projectDoc);
    component['initProjectDetails']();
    component.resourceText.editorCreated.next();
    tick();
    verify(mockSFProjectService.getProfile(projectId)).once();
    verify(mockFontService.getFontFamilyFromProject(projectDoc)).once();
  }));

  it('can determine if a resource should display right-to-left', fakeAsync(() => {
    const projectId = 'rtl-project';
    component.projectId = projectId;
    component.bookNum = 1;
    component.chapter = 1;
    const rtlProjectDoc: SFProjectProfileDoc = {
      id: projectId,
      data: createTestProjectProfile({ isRightToLeft: true })
    } as SFProjectProfileDoc;
    when(mockSFProjectService.getProfile(projectId)).thenResolve(rtlProjectDoc);
    component['initProjectDetails']();
    component.resourceText.editorCreated.next();
    tick();
    expect(component.isRightToLeft).toBe(true);
  }));

  it('project copyright banner and copyright notice should init when they exist', fakeAsync(() => {
    const projectId = 'proj-notice';
    component.projectId = projectId;
    component.bookNum = 1;
    component.chapter = 1;
    const projectNoticeDoc: SFProjectProfileDoc = {
      id: projectId,
      data: createTestProjectProfile({ copyrightBanner: 'Test copyright', copyrightNotice: 'Test notice' })
    } as SFProjectProfileDoc;
    when(mockSFProjectService.getProfile(projectId)).thenResolve(projectNoticeDoc);
    component['initProjectDetails']();
    component.resourceText.editorCreated.next();
    tick();
    expect(component.hasCopyrightBanner).toBe(true);
    expect(component.copyrightBanner).toBe('Test copyright');
    expect(component.copyrightNotice).toBe('Test notice');
  }));

  it('project copyright banner and copyright notice should not init when they do not exist', fakeAsync(() => {
    const projectId = projectDoc.id;
    component.projectId = projectId;
    component.bookNum = 1;
    component.chapter = 1;
    when(mockSFProjectService.getProfile(projectId)).thenResolve(projectDoc);
    component['initProjectDetails']();
    component.resourceText.editorCreated.next();
    tick();
    expect(component.hasCopyrightBanner).toBe(false);
    expect(component.copyrightBanner).toBe('');
    expect(component.copyrightNotice).toBeFalsy();
  }));

  describe('highlighting the verse of the target text', () => {
    beforeEach(async () => {
      // Pre-load Quill before each test to avoid async Quill import issues
      await firstValueFrom(TestBed.inject(QuillService).getQuill());
    });

    // In the resource, verses 2 and 3 are separate segments
    for (const [targetSegmentRef, expectedSegmentRefs] of [
      ['verse_1_2', ['verse_1_2']],
      ['verse_1_2-3', ['verse_1_2', 'verse_1_3']]
    ] as [string, string[]][]) {
      it(`highlights ${targetSegmentRef} when it is clicked again after a click in the resource`, fakeAsync(() => {
        const env = new TestEnvironment();
        env.setTargetState({ segmentRef: targetSegmentRef, focused: true });
        expect(env.highlightedSegmentRefs).toEqual(expectedSegmentRefs);

        env.setTargetState({ segmentRef: targetSegmentRef, focused: false });
        env.selectInResource('verse_1_1');
        expect(env.highlightedSegmentRefs).toEqual([]);

        // SUT
        env.setTargetState({ segmentRef: targetSegmentRef, focused: true });
        expect(env.highlightedSegmentRefs).toEqual(expectedSegmentRefs);
      }));
    }

    it('highlights the verse once the resource has loaded', fakeAsync(() => {
      const env = new TestEnvironment({ segmentRef: 'verse_1_2', focused: true });
      expect(env.highlightedSegmentRefs).toEqual(['verse_1_2']);
    }));

    it('highlights a heading by its own segment ref', fakeAsync(() => {
      const env = new TestEnvironment();
      env.setTargetState({ segmentRef: 's_1', focused: true });
      expect(env.highlightedSegmentRefs).toEqual(['s_1']);
    }));

    it('does not highlight a verse of another chapter', fakeAsync(() => {
      const env = new TestEnvironment();
      env.setTargetState({ segmentRef: 'verse_2_2', focused: true });
      expect(env.highlightedSegmentRefs).toEqual([]);
    }));
  });

  class TestEnvironment {
    readonly fixture: ComponentFixture<EditorResourceComponent>;

    constructor({ segmentRef, focused = false }: { segmentRef?: string; focused?: boolean } = {}) {
      const textDocId = new TextDocId('project01', 40, 1);
      const realtimeService: TestRealtimeService = TestBed.inject(TestRealtimeService);
      realtimeService.addSnapshot(TextDoc.COLLECTION, {
        id: textDocId.toString(),
        data: getTextDoc(textDocId),
        type: RichText.type.name
      });
      realtimeService.addSnapshot(SFProjectProfileDoc.COLLECTION, {
        id: textDocId.projectId,
        data: createTestProjectProfile({
          texts: [
            {
              bookNum: textDocId.bookNum,
              hasSource: false,
              chapters: [{ number: textDocId.chapterNum, lastVerse: 7, isValid: true, permissions: {} }],
              permissions: {}
            }
          ]
        })
      });
      realtimeService.addSnapshot(UserDoc.COLLECTION, {
        id: 'user01',
        data: createTestUser({ sites: { sf: { projects: [textDocId.projectId] } } })
      });
      when(mockUserService.getCurrentUser()).thenCall(() => realtimeService.subscribe(UserDoc.COLLECTION, 'user01'));
      when(mockSFProjectService.getText(anything())).thenCall(id =>
        realtimeService.subscribe(TextDoc.COLLECTION, id.toString())
      );
      when(mockSFProjectService.getProfile(anything())).thenCall(id =>
        realtimeService.subscribe(SFProjectProfileDoc.COLLECTION, id)
      );

      this.fixture = TestBed.createComponent(EditorResourceComponent);
      this.fixture.componentRef.setInput('projectId', textDocId.projectId);
      this.fixture.componentRef.setInput('bookNum', textDocId.bookNum);
      this.fixture.componentRef.setInput('chapter', textDocId.chapterNum);
      this.fixture.componentRef.setInput('segmentRef', segmentRef);
      this.fixture.componentRef.setInput('highlightSegment', focused);
      this.wait();
      this.wait();
    }

    get highlightedSegmentRefs(): (string | null)[] {
      const segments: NodeListOf<Element> = this.fixture.nativeElement.querySelectorAll(
        'usx-segment.highlight-segment'
      );
      return Array.from(segments).map(segment => segment.getAttribute('data-segment'));
    }

    /** Sets the inputs that come from the target text. */
    setTargetState({ segmentRef, focused }: { segmentRef: string; focused: boolean }): void {
      this.fixture.componentRef.setInput('segmentRef', segmentRef);
      this.fixture.componentRef.setInput('highlightSegment', focused);
      this.wait();
    }

    selectInResource(segmentRef: string): void {
      const resourceText = this.fixture.componentInstance.resourceText;
      resourceText.editor!.setSelection(resourceText.getSegmentRange(segmentRef)!.index, 0, 'user');
      this.wait();
      expect(resourceText.segmentRef).toEqual(segmentRef);
      resourceText.editor!.blur();
      this.wait();
    }

    private wait(): void {
      this.fixture.detectChanges();
      tick(EDITOR_READY_TIMEOUT);
      this.fixture.detectChanges();
    }
  }
});
