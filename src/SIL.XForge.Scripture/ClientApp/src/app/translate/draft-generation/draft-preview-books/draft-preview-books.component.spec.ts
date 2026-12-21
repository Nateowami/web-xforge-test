import { HarnessLoader } from '@angular/cdk/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { ComponentFixture, fakeAsync, TestBed, tick } from '@angular/core/testing';
import { Router } from '@angular/router';
import { SFProjectRole } from 'realtime-server/lib/esm/scriptureforge/models/sf-project-role';
import { createTestProjectProfile } from 'realtime-server/lib/esm/scriptureforge/models/sf-project-test-data';
import { TextInfoPermission } from 'realtime-server/lib/esm/scriptureforge/models/text-info-permission';
import { of, Subscription } from 'rxjs';
import { anything, capture, mock, verify, when } from 'ts-mockito';
import { ActivatedProjectService } from 'xforge-common/activated-project.service';
import { configureTestingModule, getTestTranslocoModule } from 'xforge-common/test-utils';
import { SFProjectProfileDoc } from '../../../core/models/sf-project-profile-doc';
import { BuildDto } from '../../../machine-api/build-dto';
import { DraftHandlingService } from '../draft-handling.service';
import { BookWithDraft, DraftPreviewBooksComponent } from './draft-preview-books.component';

const mockedActivatedProjectService = mock(ActivatedProjectService);
const mockedRouter = mock(Router);
const mockedDraftHandlingService = mock(DraftHandlingService);

describe('DraftPreviewBooks', () => {
  let env: TestEnvironment;

  configureTestingModule(() => ({
    imports: [getTestTranslocoModule()],
    providers: [
      { provide: ActivatedProjectService, useMock: mockedActivatedProjectService },
      { provide: Router, useMock: mockedRouter },
      { provide: DraftHandlingService, useMock: mockedDraftHandlingService }
    ]
  }));

  afterEach(() => {
    env?.progressSubscription?.unsubscribe();
  });

  it('should show books for a build', fakeAsync(() => {
    env = new TestEnvironment({
      build: {
        additionalInfo: { translationScriptureRanges: [{ projectId: 'project01', scriptureRange: 'LEV' }] }
      } as BuildDto
    });
    expect(env.draftBookCount()).toEqual(1);
  }));

  it('should show books with drafts for a project if no build', fakeAsync(() => {
    env = new TestEnvironment({ draftedScriptureRange: 'GEN;EXO' });
    expect(env.draftBookCount()).toEqual(2);
  }));

  it('should show no books for a project with no drafts if no build', fakeAsync(() => {
    env = new TestEnvironment();
    expect(env.draftBookCount()).toEqual(0);
  }));

  it('can navigate to a specific book', fakeAsync(() => {
    env = new TestEnvironment({ draftedScriptureRange: 'GEN' });
    env.getBookButtonAtIndex(0).click();
    tick();
    env.fixture.detectChanges();
    verify(mockedRouter.navigate(anything(), anything())).once();
    const [url, extras] = capture(mockedRouter.navigate).first();
    expect(url).toEqual(['/projects', 'project01', 'translate', 'GEN', '1']);
    expect(extras).toEqual({
      queryParams: { 'draft-active': true, 'draft-timestamp': undefined }
    });
  }));

  it('can navigate to an empty target book', fakeAsync(() => {
    const bookNotInProject = 'NUM';
    env = new TestEnvironment({ draftedScriptureRange: bookNotInProject });
    env.getBookButtonAtIndex(0).click();
    tick();
    env.fixture.detectChanges();
    verify(mockedRouter.navigate(anything(), anything())).once();
    const [url, extras] = capture(mockedRouter.navigate).first();
    expect(url).toEqual(['/projects', 'project01', 'translate', bookNotInProject, '1']);
    expect(extras).toEqual({
      queryParams: { 'draft-active': true, 'draft-timestamp': undefined }
    });
  }));

  it('shows the chapter range and navigates to the first drafted chapter for a partial book', fakeAsync(() => {
    // GEN (book 1) has chapters 1-3 in the project, but only 2-3 were drafted, so this is a partial draft.
    env = new TestEnvironment({
      build: {
        additionalInfo: { translationScriptureRanges: [{ projectId: 'project01', scriptureRange: 'GEN2-3' }] }
      } as BuildDto
    });

    expect(env.getBookButtonAtIndex(0).textContent!.trim()).toBe('Genesis 2-3');

    env.getBookButtonAtIndex(0).click();
    tick();
    env.fixture.detectChanges();

    const [url] = capture(mockedRouter.navigate).first();
    expect(url).toEqual(['/projects', 'project01', 'translate', 'GEN', '2']);
  }));

  it('navigates to the first chapter with drafted verses for a whole-book draft', fakeAsync(() => {
    // The source only had text in chapter 3, but the whole book was drafted, so chapters 1 and 2 have blank verses
    env = new TestEnvironment({ draftedScriptureRange: 'GEN' });
    when(mockedDraftHandlingService.getFirstDraftedChapter(anything(), anything(), anything())).thenResolve(3);

    env.getBookButtonAtIndex(0).click();
    tick();
    env.fixture.detectChanges();

    const [url] = capture(mockedRouter.navigate).first();
    expect(url).toEqual(['/projects', 'project01', 'translate', 'GEN', '3']);
    verify(mockedDraftHandlingService.getFirstDraftedChapter('project01', 1, undefined)).once();
  }));

  it('looks for drafted verses in the draft of the build being previewed', fakeAsync(() => {
    const dateGenerated = '2026-10-14T06:37:16.000Z';
    env = new TestEnvironment({
      build: {
        additionalInfo: {
          dateGenerated,
          translationScriptureRanges: [{ projectId: 'project01', scriptureRange: 'GEN' }]
        }
      } as BuildDto
    });
    when(mockedDraftHandlingService.getFirstDraftedChapter(anything(), anything(), anything())).thenResolve(2);

    env.getBookButtonAtIndex(0).click();
    tick();
    env.fixture.detectChanges();

    const [url, extras] = capture(mockedRouter.navigate).first();
    expect(url).toEqual(['/projects', 'project01', 'translate', 'GEN', '2']);
    expect(extras).toEqual({ queryParams: { 'draft-active': true, 'draft-timestamp': dateGenerated } });
    const [, , timestamp] = capture(mockedDraftHandlingService.getFirstDraftedChapter).last();
    expect(timestamp).toEqual(new Date(dateGenerated));
  }));

  it('does not fetch the draft when the drafted chapters are known', fakeAsync(() => {
    env = new TestEnvironment({ draftedScriptureRange: 'GEN2-3' });

    env.getBookButtonAtIndex(0).click();
    tick();
    env.fixture.detectChanges();

    const [url] = capture(mockedRouter.navigate).first();
    expect(url).toEqual(['/projects', 'project01', 'translate', 'GEN', '2']);
    verify(mockedDraftHandlingService.getFirstDraftedChapter(anything(), anything(), anything())).never();
  }));

  it('disables the book buttons while looking for the first drafted chapter', fakeAsync(() => {
    env = new TestEnvironment({ draftedScriptureRange: 'GEN;EXO' });
    const resolveFirstDraftedChapter = env.deferFirstDraftedChapter();

    env.getBookButtonAtIndex(0).click();
    env.fixture.detectChanges();
    expect(env.getBookButtonAtIndex(0).disabled).toBe(true);
    expect(env.getBookButtonAtIndex(1).disabled).toBe(true);
    // Clicking a disabled button dispatches nothing, so call navigate directly to reach its own guard
    void env.component.navigate(env.bookWithDraftAtIndex(0));
    void env.component.navigate(env.bookWithDraftAtIndex(1));

    resolveFirstDraftedChapter(3);
    tick();
    env.fixture.detectChanges();

    verify(mockedDraftHandlingService.getFirstDraftedChapter(anything(), anything(), anything())).once();
    verify(mockedRouter.navigate(anything(), anything())).once();
    const [url] = capture(mockedRouter.navigate).first();
    expect(url).toEqual(['/projects', 'project01', 'translate', 'GEN', '3']);
    expect(env.getBookButtonAtIndex(0).disabled).toBe(false);
  }));

  it('does not navigate if the user went elsewhere while the draft was downloading', fakeAsync(() => {
    env = new TestEnvironment({ draftedScriptureRange: 'GEN' });
    when(mockedRouter.url).thenReturn('/projects/project01/translate/EXO/1');
    const resolveFirstDraftedChapter = env.deferFirstDraftedChapter();

    env.getBookButtonAtIndex(0).click();
    when(mockedRouter.url).thenReturn('/projects/project01/translate/EXO/2');
    resolveFirstDraftedChapter(3);
    tick();
    env.fixture.detectChanges();

    verify(mockedRouter.navigate(anything(), anything())).never();
    expect(env.getBookButtonAtIndex(0).disabled).toBe(false);
  }));

  it('does not navigate if the book list was closed while the draft was downloading', fakeAsync(() => {
    env = new TestEnvironment({ draftedScriptureRange: 'GEN' });
    const resolveFirstDraftedChapter = env.deferFirstDraftedChapter();

    env.getBookButtonAtIndex(0).click();
    env.fixture.destroy();
    resolveFirstDraftedChapter(3);
    tick();

    verify(mockedRouter.navigate(anything(), anything())).never();
  }));

  it('does not show a chapter range when the whole book was drafted', fakeAsync(() => {
    // Genesis has 50 chapters; all 50 were drafted, so it is a whole-book draft and no range is shown.
    env = new TestEnvironment({
      build: {
        additionalInfo: { translationScriptureRanges: [{ projectId: 'project01', scriptureRange: 'GEN1-50' }] }
      } as BuildDto
    });

    expect(env.getBookButtonAtIndex(0).textContent!.trim()).toBe('Genesis');
  }));
});

class TestEnvironment {
  component: DraftPreviewBooksComponent;
  fixture: ComponentFixture<DraftPreviewBooksComponent>;
  progressSubscription?: Subscription;
  loader: HarnessLoader;
  readonly paratextId = 'pt01';
  mockProjectDoc: SFProjectProfileDoc = {
    data: createTestProjectProfile({
      paratextId: this.paratextId,
      texts: [
        {
          bookNum: 1,
          hasSource: true,
          chapters: [{ number: 1 }, { number: 2 }, { number: 3 }],
          permissions: { user01: TextInfoPermission.Write }
        },
        {
          bookNum: 2,
          hasSource: true,
          chapters: [{ number: 1 }, { number: 2 }],
          permissions: { user01: TextInfoPermission.Write }
        },
        {
          bookNum: 3,
          hasSource: true,
          chapters: [{ number: 1 }, { number: 2 }],
          permissions: { user01: TextInfoPermission.Read }
        }
      ],
      userRoles: { user01: SFProjectRole.ParatextAdministrator, user02: SFProjectRole.ParatextTranslator },
      translateConfig: {
        source: { projectRef: 'test' },
        draftConfig: {}
      }
    })
  } as SFProjectProfileDoc;

  constructor({ build, draftedScriptureRange }: { build?: BuildDto; draftedScriptureRange?: string } = {}) {
    when(mockedDraftHandlingService.getFirstDraftedChapter(anything(), anything(), anything())).thenResolve(undefined);
    if (draftedScriptureRange != null) {
      this.mockProjectDoc.data!.translateConfig.draftConfig.draftedScriptureRange = draftedScriptureRange;
    }
    when(mockedActivatedProjectService.changes$).thenReturn(of(this.mockProjectDoc));
    when(mockedActivatedProjectService.projectDoc).thenReturn(this.mockProjectDoc);
    when(mockedActivatedProjectService.projectId).thenReturn('project01');
    this.fixture = TestBed.createComponent(DraftPreviewBooksComponent);
    this.component = this.fixture.componentInstance;
    this.component.build = build;
    this.loader = TestbedHarnessEnvironment.loader(this.fixture);
    tick();
    this.fixture.detectChanges();
  }

  /** Makes the search for the first drafted chapter wait until the returned function is called with its result. */
  deferFirstDraftedChapter(): (chapter: number | undefined) => void {
    let resolveFirstDraftedChapter: (chapter: number | undefined) => void = () => {};
    when(mockedDraftHandlingService.getFirstDraftedChapter(anything(), anything(), anything())).thenReturn(
      new Promise(resolve => (resolveFirstDraftedChapter = resolve))
    );
    return chapter => resolveFirstDraftedChapter(chapter);
  }

  draftBookCount(): number {
    return this.fixture.nativeElement.querySelectorAll('.draft-book-button').length;
  }

  bookWithDraftAtIndex(index: number): BookWithDraft {
    let books: BookWithDraft[] = [];
    this.component.booksWithDrafts$.subscribe(b => (books = b)).unsubscribe();
    return books[index];
  }

  getBookButtonAtIndex(index: number): HTMLButtonElement {
    return this.fixture.nativeElement.querySelectorAll('.draft-book-button')[index];
  }
}
