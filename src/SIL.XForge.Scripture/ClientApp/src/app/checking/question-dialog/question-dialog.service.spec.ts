import { TestBed } from '@angular/core/testing';
import { MatDialogConfig, MatDialogRef } from '@angular/material/dialog';
import { VerseRef } from '@sillsdev/scripture';
import {
  getQuestionDocId,
  Question,
  QUESTIONS_COLLECTION
} from 'realtime-server/lib/esm/scriptureforge/models/question';
import { SFProjectProfile } from 'realtime-server/lib/esm/scriptureforge/models/sf-project';
import { SFProjectRole } from 'realtime-server/lib/esm/scriptureforge/models/sf-project-role';
import { createTestProjectProfile } from 'realtime-server/lib/esm/scriptureforge/models/sf-project-test-data';
import { TextInfo } from 'realtime-server/lib/esm/scriptureforge/models/text-info';
import { fromVerseRef } from 'realtime-server/lib/esm/scriptureforge/models/verse-ref-data';
import { Subject } from 'rxjs';
import { anything, instance, mock, verify, when } from 'ts-mockito';
import { DialogService } from 'xforge-common/dialog.service';
import { FileService } from 'xforge-common/file.service';
import { FileType } from 'xforge-common/models/file-offline-data';
import { NoticeService } from 'xforge-common/notice.service';
import { provideTestRealtime } from 'xforge-common/test-realtime-providers';
import { TestRealtimeService } from 'xforge-common/test-realtime.service';
import { configureTestingModule, getTestTranslocoModule } from 'xforge-common/test-utils';
import { UserService } from 'xforge-common/user.service';
import { QuestionDoc } from '../../core/models/question-doc';
import { SFProjectProfileDoc } from '../../core/models/sf-project-profile-doc';
import { SF_TYPE_REGISTRY } from '../../core/models/sf-type-registry';
import { TextsByBookId } from '../../core/models/texts-by-book-id';
import { SFProjectService } from '../../core/sf-project.service';
import { CheckingQuestionsService } from '../checking/checking-questions.service';
import {
  QuestionDialogComponent,
  QuestionDialogComponentData,
  QuestionDialogData,
  QuestionDialogSaveRequest
} from './question-dialog.component';
import { QuestionDialogService } from './question-dialog.service';

const mockedDialogService = mock(DialogService);
const mockedProjectService = mock(SFProjectService);
const mockedQuestionsService = mock(CheckingQuestionsService);
const mockedUserService = mock(UserService);
const mockedNoticeService = mock(NoticeService);
const mockedFileService = mock(FileService);

describe('QuestionDialogService', () => {
  configureTestingModule(() => ({
    imports: [getTestTranslocoModule(false)],
    providers: [
      provideTestRealtime(SF_TYPE_REGISTRY),
      { provide: FileService, useMock: mockedFileService },
      { provide: DialogService, useMock: mockedDialogService },
      { provide: SFProjectService, useMock: mockedProjectService },
      { provide: CheckingQuestionsService, useMock: mockedQuestionsService },
      { provide: UserService, useMock: mockedUserService },
      { provide: NoticeService, useMock: mockedNoticeService }
    ]
  }));

  it('should add a question', async () => {
    const env = new TestEnvironment();
    const result: QuestionDialogSaveRequest = {
      text: 'question added',
      verseRef: new VerseRef('MAT 1:3'),
      audio: {}
    };
    env.openDialog();
    await env.save(result);
    verify(mockedQuestionsService.createQuestion(env.PROJECT01, anything(), undefined, undefined)).once();
    expect().nothing();
  });

  it('saves the question while the dialog is still open and returns the question the dialog closes with', async () => {
    const env = new TestEnvironment();
    const result: QuestionDialogSaveRequest = {
      text: 'question added',
      verseRef: new VerseRef('MAT 1:3'),
      audio: { fileName: 'someFileName.mp3', blob: new Blob() }
    };
    const createdQuestionDoc = env.addQuestion(env.getNewQuestion());
    when(mockedQuestionsService.createQuestion(env.PROJECT01, anything(), anything(), anything())).thenResolve(
      createdQuestionDoc
    );
    const questionDialogPromise = env.openDialog();
    // Nothing is saved until the dialog asks for it
    verify(mockedQuestionsService.createQuestion(anything(), anything(), anything(), anything())).never();
    expect(await env.save(result)).toBe(createdQuestionDoc);
    verify(mockedQuestionsService.createQuestion(env.PROJECT01, anything(), 'someFileName.mp3', anything())).once();
    env.closeDialog(createdQuestionDoc);
    expect(await questionDialogPromise).toBe(createdQuestionDoc);
  });

  it('should not add a question if cancelled', async () => {
    const env = new TestEnvironment();
    const questionDialogPromise = env.openDialog();
    env.closeDialog('close');
    expect(await questionDialogPromise).toBeUndefined();
    verify(mockedQuestionsService.createQuestion(env.PROJECT01, anything())).never();
  });

  it('should not create question if user does not have permission', async () => {
    const env = new TestEnvironment();
    const result: QuestionDialogSaveRequest = {
      text: 'This question is added just as user role is changed',
      verseRef: new VerseRef('MAT 1:3'),
      audio: {}
    };
    env.openDialog();
    env.updateUserRole(SFProjectRole.CommunityChecker);
    // Trying again can't succeed, so the dialog is told to close rather than stay open.
    expect(await env.save(result)).toEqual('close');
    verify(mockedQuestionsService.createQuestion(env.PROJECT01, anything())).never();
    verify(mockedNoticeService.show('question_dialog.add_question_denied')).once();
  });

  it('uploads audio when provided', async () => {
    const env = new TestEnvironment();
    const result: QuestionDialogSaveRequest = {
      text: 'question added',
      verseRef: new VerseRef('MAT 1:3'),
      audio: { fileName: 'someFileName.mp3', blob: new Blob() }
    };
    env.openDialog();
    await env.save(result);
    verify(mockedQuestionsService.createQuestion(env.PROJECT01, anything(), 'someFileName.mp3', anything())).once();
    expect().nothing();
  });

  it('edits a question', async () => {
    const env = new TestEnvironment();
    const result: QuestionDialogSaveRequest = {
      text: 'question edited',
      verseRef: new VerseRef('MAT 1:3'),
      audio: {}
    };
    const questionDoc = env.addQuestion(env.getNewQuestion());
    expect(questionDoc!.data!.text).toBe('question to be edited');
    env.openDialog(questionDoc);
    expect(await env.save(result)).toBe(questionDoc);
    expect(questionDoc!.data!.text).toBe('question edited');
  });

  it('leaves the question unchanged if the audio fails to upload or store', async () => {
    const env = new TestEnvironment();
    const result: QuestionDialogSaveRequest = {
      text: 'question added',
      verseRef: new VerseRef('MAT 1:3'),
      audio: { fileName: 'someFileName.mp3', blob: new Blob() }
    };
    when(
      mockedFileService.uploadFile(
        FileType.Audio,
        env.PROJECT01,
        QuestionDoc.COLLECTION,
        anything(),
        anything(),
        anything(),
        anything(),
        anything()
      )
    ).thenResolve(undefined);
    const questionDoc = env.addQuestion(env.getNewQuestion());
    const questionDialogPromise = env.openDialog(questionDoc);
    // Resolving to undefined keeps the dialog open
    expect(await env.save(result)).toBeUndefined();
    expect(questionDoc.data!.text).toBe('question to be edited');
    // The user then cancels the dialog
    env.closeDialog('close');
    expect(await questionDialogPromise).toBe(questionDoc);
  });

  it('removes audio if audio deleted', async () => {
    const env = new TestEnvironment();
    const result: QuestionDialogSaveRequest = {
      text: 'question edited',
      verseRef: new VerseRef('MAT 1:3'),
      audio: { status: 'reset' }
    };
    const audioUrl = 'anAudioFile.mp3';
    const questionDoc = env.addQuestion(env.getNewQuestion(audioUrl));
    expect(questionDoc!.data!.audioUrl).toBe(audioUrl);
    env.openDialog(questionDoc);
    await env.save(result);
    expect(questionDoc!.data!.audioUrl).toBeUndefined();
    verify(
      mockedFileService.deleteFile(FileType.Audio, env.PROJECT01, QuestionDoc.COLLECTION, anything(), anything())
    ).once();
  });
});

interface UserInfo {
  id: string;
  role: string;
}

class TestEnvironment {
  readonly service: QuestionDialogService;
  readonly mockedDialogRef = mock<MatDialogRef<QuestionDialogComponent, QuestionDoc | 'close'>>(MatDialogRef);
  textsByBookId: TextsByBookId;
  projectProfileDoc: SFProjectProfileDoc;
  matthewText: TextInfo = {
    bookNum: 40,
    hasSource: false,
    chapters: [
      { number: 1, lastVerse: 25, isValid: true, permissions: {} },
      { number: 3, lastVerse: 17, isValid: true, permissions: {} }
    ],
    permissions: {}
  };
  readonly PROJECT01: string = 'project01';
  adminUser: UserInfo = { id: 'user01', role: SFProjectRole.ParatextAdministrator };

  dialogData?: QuestionDialogComponentData;
  private readonly afterClosed$ = new Subject<QuestionDoc | 'close'>();

  private testProjectProfile: SFProjectProfile = createTestProjectProfile({
    texts: [this.matthewText],
    userRoles: {
      [this.adminUser.id]: this.adminUser.role
    }
  });
  private readonly realtimeService: TestRealtimeService = TestBed.inject<TestRealtimeService>(TestRealtimeService);

  constructor() {
    this.service = TestBed.inject(QuestionDialogService);
    this.textsByBookId = { ['MAT']: this.matthewText };

    this.realtimeService.addSnapshot<SFProjectProfile>(SFProjectProfileDoc.COLLECTION, {
      id: this.PROJECT01,
      data: this.testProjectProfile
    });
    this.projectProfileDoc = this.realtimeService.get<SFProjectProfileDoc>(
      SFProjectProfileDoc.COLLECTION,
      this.PROJECT01
    );

    when(mockedDialogService.openMatDialog(anything(), anything())).thenCall(
      (_component, config: MatDialogConfig<QuestionDialogComponentData>) => {
        this.dialogData = config.data ?? undefined;
        return instance(this.mockedDialogRef);
      }
    );
    when(this.mockedDialogRef.afterClosed()).thenReturn(this.afterClosed$);
    when(mockedUserService.currentUserId).thenReturn(this.adminUser.id);
    when(mockedProjectService.getProfile(anything())).thenCall(id =>
      this.realtimeService.subscribe(SFProjectProfileDoc.COLLECTION, id)
    );
  }

  /** Opens the dialog, which stays open until closeDialog is called. */
  openDialog(questionDoc?: QuestionDoc): Promise<QuestionDoc | undefined> {
    return this.service.questionDialog(this.getQuestionDialogData(questionDoc));
  }

  /** Saves the question, as the open dialog does when the user clicks Save. */
  save(result: QuestionDialogSaveRequest): Promise<QuestionDoc | 'close' | undefined> {
    return this.dialogData!.saveQuestion(result);
  }

  closeDialog(result: QuestionDoc | 'close'): void {
    this.afterClosed$.next(result);
    this.afterClosed$.complete();
  }

  addQuestion(question: Question): QuestionDoc {
    this.realtimeService.addSnapshot<Question>(QUESTIONS_COLLECTION, {
      id: getQuestionDocId(this.PROJECT01, question.dataId),
      data: question
    });
    return this.realtimeService.get(QUESTIONS_COLLECTION, getQuestionDocId(this.PROJECT01, question.dataId));
  }

  getNewQuestion(audioUrl?: string): Question {
    const date = new Date().toJSON();
    return {
      dataId: 'q1Id',
      text: 'question to be edited',
      verseRef: fromVerseRef(new VerseRef('MAT 1:3')),
      answers: [],
      isArchived: false,
      audioUrl: audioUrl,
      ownerRef: 'ownerId',
      projectRef: this.PROJECT01,
      dateCreated: date,
      dateModified: date
    };
  }

  getQuestionDialogData(questionDoc?: QuestionDoc): QuestionDialogData {
    return {
      questionDoc,
      projectDoc: this.projectProfileDoc,
      textsByBookId: this.textsByBookId,
      projectId: this.PROJECT01
    };
  }

  updateUserRole(role: string): void {
    const projectProfileDoc = this.realtimeService.get<SFProjectProfileDoc>(
      SFProjectProfileDoc.COLLECTION,
      this.PROJECT01
    );
    const userRole = projectProfileDoc.data!.userRoles;
    userRole[this.adminUser.id] = role;
    projectProfileDoc.submitJson0Op(op => {
      op.set(p => p.userRoles, userRole);
    }, false);
  }
}
