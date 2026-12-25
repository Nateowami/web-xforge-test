import { provideHttpClient, withInterceptorsFromDi } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, fakeAsync, TestBed, tick } from '@angular/core/testing';
import { ActivatedRoute, ActivatedRouteSnapshot, Router, UrlTree } from '@angular/router';
import { User } from 'realtime-server/lib/esm/common/models/user';
import { createTestUser } from 'realtime-server/lib/esm/common/models/user-test-data';
import { SFProjectProfile } from 'realtime-server/lib/esm/scriptureforge/models/sf-project';
import { SFProjectRole } from 'realtime-server/lib/esm/scriptureforge/models/sf-project-role';
import { createTestProjectProfile } from 'realtime-server/lib/esm/scriptureforge/models/sf-project-test-data';
import {
  getSFProjectUserConfigDocId,
  SFProjectUserConfig
} from 'realtime-server/lib/esm/scriptureforge/models/sf-project-user-config';
import { createTestProjectUserConfig } from 'realtime-server/lib/esm/scriptureforge/models/sf-project-user-config-test-data';
import { of } from 'rxjs';
import { anything, deepEqual, mock, verify, when } from 'ts-mockito';
import { AuthService } from 'xforge-common/auth.service';
import { DialogService } from 'xforge-common/dialog.service';
import { UserDoc } from 'xforge-common/models/user-doc';
import { OnlineStatusService } from 'xforge-common/online-status.service';
import { TestOnlineStatusService } from 'xforge-common/test-online-status.service';
import { provideTestOnlineStatus } from 'xforge-common/test-online-status-providers';
import { provideTestRealtime } from 'xforge-common/test-realtime-providers';
import { TestRealtimeService } from 'xforge-common/test-realtime.service';
import { configureTestingModule, getTestTranslocoModule } from 'xforge-common/test-utils';
import { UserService } from 'xforge-common/user.service';
import { ResumeCheckingService } from '../checking/checking/resume-checking.service';
import { SFProjectProfileDoc } from '../core/models/sf-project-profile-doc';
import { SFProjectUserConfigDoc } from '../core/models/sf-project-user-config-doc';
import { SF_TYPE_REGISTRY } from '../core/models/sf-type-registry';
import { ProjectComponent, USER_DOC_FETCH_TIMEOUT_MS } from './project.component';

const mockedAuthService = mock(AuthService);
const mockedUserService = mock(UserService);
const mockedActivatedRoute = mock(ActivatedRoute);
const mockedRouter = mock(Router);
const mockResumeCheckingService = mock(ResumeCheckingService);
const mockedDialogService = mock(DialogService);

describe('ProjectComponent', () => {
  configureTestingModule(() => ({
    imports: [getTestTranslocoModule()],
    providers: [
      provideTestRealtime(SF_TYPE_REGISTRY),
      { provide: AuthService, useMock: mockedAuthService },
      { provide: UserService, useMock: mockedUserService },
      { provide: ActivatedRoute, useMock: mockedActivatedRoute },
      { provide: Router, useMock: mockedRouter },
      { provide: ResumeCheckingService, useMock: mockResumeCheckingService },
      { provide: DialogService, useMock: mockedDialogService },
      { provide: OnlineStatusService, useClass: TestOnlineStatusService },
      provideTestOnlineStatus(),
      provideHttpClient(withInterceptorsFromDi()),
      provideHttpClientTesting()
    ]
  }));

  it('navigate to last text', fakeAsync(() => {
    const env = new TestEnvironment();
    env.setProjectData({ selectedTask: 'translate', selectedBooknum: 41, memberProjectIdSuffixes: [1] });
    env.fixture.detectChanges();
    tick();

    verify(mockedRouter.navigate(deepEqual(['projects', 'project1', 'translate', 'MRK']), anything())).once();
    expect().nothing();
  }));

  it('navigate to first text when no last selected text', fakeAsync(() => {
    const env = new TestEnvironment();
    env.setProjectData({ memberProjectIdSuffixes: [1] });
    env.fixture.detectChanges();
    tick();

    verify(mockedRouter.navigate(deepEqual(['projects', 'project1', 'translate', 'MAT']), anything())).once();
    expect().nothing();
  }));

  it('navigate to first text when last selected text missing', fakeAsync(() => {
    const env = new TestEnvironment();
    const missingBookNum = 44;
    env.setProjectData({ selectedTask: 'translate', selectedBooknum: missingBookNum, memberProjectIdSuffixes: [1] });
    env.fixture.detectChanges();
    tick();

    verify(mockedRouter.navigate(deepEqual(['projects', 'project1', 'translate', 'ACT']), anything())).never();
    verify(mockedRouter.navigate(deepEqual(['projects', 'project1', 'translate', 'MAT']), anything())).once();
    expect().nothing();
  }));

  it('navigate to checking tool if a checker and no last selected task', fakeAsync(() => {
    const env = new TestEnvironment();
    env.setProjectData({ role: SFProjectRole.CommunityChecker, memberProjectIdSuffixes: [1] });
    env.fixture.detectChanges();
    tick();

    verify(mockedRouter.navigate(deepEqual(['projects', 'project1', 'checking', 'JHN', '1']), anything())).once();
    expect().nothing();
  }));

  it('navigates to checking tool if selected task is checking', fakeAsync(() => {
    const env = new TestEnvironment();
    env.setProjectData({ selectedTask: 'checking', memberProjectIdSuffixes: [1] });
    env.fixture.detectChanges();
    tick();

    verify(mockedRouter.navigate(deepEqual(['projects', 'project1', 'checking', 'JHN', '1']), anything())).once();
    expect().nothing();
  }));

  it('navigate to overview when no texts', fakeAsync(() => {
    const env = new TestEnvironment();
    env.setProjectData({ hasTexts: false, memberProjectIdSuffixes: [1] });
    env.fixture.detectChanges();
    tick();

    verify(mockedRouter.navigate(deepEqual(['projects', 'project1', 'translate']), anything())).once();
    expect().nothing();
  }));

  it('if checking is disabled, navigate to translate app, even if last location was in checking app', fakeAsync(() => {
    const env = new TestEnvironment();
    env.setProjectData({
      selectedTask: 'checking',
      selectedBooknum: 41,
      hasTexts: true,
      checkingEnabled: false,
      memberProjectIdSuffixes: [1]
    });
    env.fixture.detectChanges();
    tick();

    verify(mockedRouter.navigate(deepEqual(['projects', 'project1', 'translate', 'MRK']), anything())).once();
    expect().nothing();
  }));

  it('doesnt allow commenters to navigate to community checking', fakeAsync(() => {
    const env = new TestEnvironment();
    env.setProjectData({
      selectedTask: 'checking',
      memberProjectIdSuffixes: [1],
      selectedBooknum: 41,
      role: SFProjectRole.Commenter
    });
    env.fixture.detectChanges();
    tick();

    verify(mockedRouter.navigate(deepEqual(['projects', 'project1', 'translate', 'MRK']), anything())).once();
    expect().nothing();
  }));

  it('shows page not found when project does not exist', fakeAsync(() => {
    const env = new TestEnvironment();
    env.fixture.detectChanges();
    tick();
    env.fixture.detectChanges();

    verify(mockedRouter.navigate(anything(), anything())).never();
    expect(env.component.projectNotFound).toBe(true);
    expect(env.pageNotFound).not.toBeNull();
    env.fixture.destroy();
  }));

  it('shows page not found when user is not on the project', fakeAsync(() => {
    const env = new TestEnvironment();
    env.setProjectData({ memberProjectIdSuffixes: [2] });
    env.fixture.detectChanges();
    tick();
    env.fixture.detectChanges();

    verify(mockedRouter.navigate(anything(), anything())).never();
    expect(env.component.projectNotFound).toBe(true);
    expect(env.pageNotFound).not.toBeNull();
    env.fixture.destroy();
  }));

  it('shows page not found when offline and user is not on the project', fakeAsync(() => {
    const env = new TestEnvironment();
    env.testOnlineStatusService.setIsOnline(false);
    env.setProjectData({ memberProjectIdSuffixes: [] });
    const onlineFetch = spyOn(env.realtimeService.get<UserDoc>(UserDoc.COLLECTION, 'user01'), 'onlineFetch');
    env.fixture.detectChanges();
    tick();
    env.fixture.detectChanges();

    expect(onlineFetch).not.toHaveBeenCalled();
    expect(env.component.projectNotFound).toBe(true);
    expect(env.pageNotFound).not.toBeNull();
    env.fixture.destroy();
  }));

  it('navigates to project instead of page not found if user doc was out of date', fakeAsync(() => {
    const env = new TestEnvironment();
    env.setProjectData({ memberProjectIdSuffixes: [] });
    // Simulate the server having already added the user to the project, which the client only learns of on fetch
    const userDoc: UserDoc = env.realtimeService.get<UserDoc>(UserDoc.COLLECTION, 'user01');
    spyOn(userDoc, 'onlineFetch').and.callFake(async () => {
      // As with ShareDB, the fetched op arrives asynchronously as a remote change, while the fetch is still pending
      await Promise.resolve();
      env.setProjectData({ memberProjectIdSuffixes: [1] });
      userDoc.submitJson0Op(op => op.set(u => u.sites, { sf: { projects: ['project1'] } }), false);
    });
    env.fixture.detectChanges();
    tick();
    env.fixture.detectChanges();

    verify(mockedRouter.navigate(deepEqual(['projects', 'project1', 'translate', 'MAT']), anything())).once();
    expect(env.component.projectNotFound).toBe(false);
    expect(env.pageNotFound).toBeNull();
    env.fixture.destroy();
  }));

  it('shows page not found if fetching the user doc fails', fakeAsync(() => {
    const env = new TestEnvironment();
    env.setProjectData({ memberProjectIdSuffixes: [] });
    const userDoc: UserDoc = env.realtimeService.get<UserDoc>(UserDoc.COLLECTION, 'user01');
    spyOn(userDoc, 'onlineFetch').and.rejectWith(new Error('Connection closed'));
    env.fixture.detectChanges();
    tick();
    env.fixture.detectChanges();

    verify(mockedRouter.navigate(anything(), anything())).never();
    expect(env.component.projectNotFound).toBe(true);
    expect(env.pageNotFound).not.toBeNull();
    env.fixture.destroy();
  }));

  it('shows page not found if fetching the user doc does not finish', fakeAsync(() => {
    const env = new TestEnvironment();
    env.setProjectData({ memberProjectIdSuffixes: [] });
    const userDoc: UserDoc = env.realtimeService.get<UserDoc>(UserDoc.COLLECTION, 'user01');
    spyOn(userDoc, 'onlineFetch').and.returnValue(new Promise<void>(() => {}));
    env.fixture.detectChanges();
    tick();
    env.fixture.detectChanges();
    expect(env.pageNotFound).toBeNull();
    expect(env.component.isLoadingData).toBe(true);

    tick(USER_DOC_FETCH_TIMEOUT_MS);
    env.fixture.detectChanges();
    expect(env.component.isLoadingData).toBe(false);
    expect(env.component.projectNotFound).toBe(true);
    expect(env.pageNotFound).not.toBeNull();

    // Simulate the user doc changes arriving once the connection recovers
    env.addUserToProject(1);
    env.fixture.detectChanges();
    verify(mockedRouter.navigate(deepEqual(['projects', 'project1', 'translate', 'MAT']), anything())).once();
    expect(env.pageNotFound).toBeNull();
    env.fixture.destroy();
  }));

  it('stops loading when a repeated check still does not find the project', fakeAsync(() => {
    const env = new TestEnvironment();
    env.setProjectData({ memberProjectIdSuffixes: [] });
    env.fixture.detectChanges();
    tick();
    expect(env.component.projectNotFound).toBe(true);
    expect(env.component.isLoadingData).toBe(false);

    // An unrelated change to the user doc
    const userDoc: UserDoc = env.realtimeService.get<UserDoc>(UserDoc.COLLECTION, 'user01');
    let finishFetch: () => void = () => {};
    spyOn(userDoc, 'onlineFetch').and.returnValue(new Promise<void>(resolve => (finishFetch = resolve)));
    void userDoc.submitJson0Op(op => op.set<string>(u => u.displayName, 'New name'), false);
    tick();
    expect(env.component.isLoadingData).toBe(true);

    // SUT
    finishFetch();
    tick();
    expect(env.component.projectNotFound).toBe(true);
    expect(env.component.isLoadingData).toBe(false);
    env.fixture.destroy();
  }));

  it('stops loading when fetching the user doc restores a project that was found before', fakeAsync(() => {
    const env = new TestEnvironment();
    env.setProjectData({ memberProjectIdSuffixes: [1] });
    env.fixture.detectChanges();
    tick();
    verify(mockedRouter.navigate(anything(), anything())).once();

    const userDoc: UserDoc = env.realtimeService.get<UserDoc>(UserDoc.COLLECTION, 'user01');
    const onlineFetch = spyOn(userDoc, 'onlineFetch').and.callFake(async () => {
      expect(env.component.isLoadingData).toBe(true);
      await Promise.resolve();
      void userDoc.submitJson0Op(op => op.set(u => u.sites, { sf: { projects: ['project1'] } }), false);
    });

    // SUT
    void userDoc.submitJson0Op(op => op.set(u => u.sites, { sf: { projects: [] } }), false);
    tick();
    expect(onlineFetch).toHaveBeenCalledTimes(1);
    expect(env.component.isLoadingData).toBe(false);
    expect(env.component.projectNotFound).toBe(false);
    verify(mockedRouter.navigate(anything(), anything())).once();
    env.fixture.destroy();
  }));

  it('navigate old sharing link to new joining link', fakeAsync(() => {
    const env = new TestEnvironment(true);
    env.fixture.detectChanges();
    tick();
    verify(mockedRouter.navigateByUrl('/join/shareKey01', anything())).once();
    verify(mockedRouter.navigate(anything(), anything())).never();
    expect().nothing();
  }));

  it('should only navigate to project if user is on the project', fakeAsync(() => {
    const env = new TestEnvironment();
    env.setProjectData({
      selectedTask: 'checking',
      selectedBooknum: 41,
      hasTexts: true,
      checkingEnabled: false,
      memberProjectIdSuffixes: []
    });
    env.fixture.detectChanges();
    tick();

    verify(mockedRouter.navigate(anything(), anything())).never();

    env.addUserToProject(1);
    env.fixture.detectChanges();
    verify(mockedRouter.navigate(deepEqual(['projects', 'project1', 'translate', 'MAT']), anything())).once();
    expect(env.component.projectNotFound).toBe(false);
    expect(env.pageNotFound).toBeNull();
    env.fixture.destroy();
  }));
});

class TestEnvironment {
  readonly component: ProjectComponent;
  readonly fixture: ComponentFixture<ProjectComponent>;
  readonly realtimeService: TestRealtimeService = TestBed.inject<TestRealtimeService>(TestRealtimeService);
  readonly testOnlineStatusService = TestBed.inject(OnlineStatusService) as TestOnlineStatusService;

  constructor(enableSharing = false) {
    when(mockedActivatedRoute.params).thenReturn(of({ projectId: 'project1' }));
    when(mockedUserService.currentUserId).thenReturn('user01');
    when(mockedUserService.currentProjectId(anything())).thenReturn('project1');
    when(mockedUserService.getCurrentUser()).thenCall(() =>
      this.realtimeService.subscribe(UserDoc.COLLECTION, 'user01')
    );
    const snapshot = new ActivatedRouteSnapshot();
    snapshot.queryParams = enableSharing ? { sharing: 'true', shareKey: 'shareKey01' } : {};
    when(mockedActivatedRoute.snapshot).thenReturn(snapshot);

    // Just mock the response.  Testing of the actual service functionality can be in the service spec.
    when(mockResumeCheckingService.resumeLink$).thenReturn(of(['projects', 'project1', 'checking', 'JHN', '1']));

    when(mockedDialogService.message(anything())).thenResolve();
    when(mockedRouter.createUrlTree(anything(), anything())).thenReturn({ toString: () => '/projects' } as UrlTree);

    this.fixture = TestBed.createComponent(ProjectComponent);
    this.component = this.fixture.componentInstance;
  }

  setProjectData(
    args: {
      projectIdSuffix?: number;
      hasTexts?: boolean;
      selectedTask?: string;
      selectedBooknum?: number;
      role?: SFProjectRole;
      checkingEnabled?: boolean;
      memberProjectIdSuffixes?: number[];
    } = {}
  ): void {
    if (args.projectIdSuffix != null) {
      when(mockedActivatedRoute.params).thenReturn(of({ projectId: `project${args.projectIdSuffix}` }));
    }
    const memberProjectIdSuffixes: number[] = args.memberProjectIdSuffixes ?? [];
    for (const projectIdSuffix of memberProjectIdSuffixes) {
      const projectId = `project${projectIdSuffix}`;
      this.realtimeService.addSnapshot<SFProjectUserConfig>(SFProjectUserConfigDoc.COLLECTION, {
        id: getSFProjectUserConfigDocId(projectId, 'user01'),
        data: createTestProjectUserConfig({
          projectRef: projectId,
          ownerRef: 'user01',
          selectedTask: args.selectedTask,
          selectedBookNum: args.selectedTask == null ? undefined : args.selectedBooknum,
          isTargetTextRight: true
        })
      });

      this.realtimeService.addSnapshot<SFProjectProfile>(SFProjectProfileDoc.COLLECTION, {
        id: projectId,
        data: createTestProjectProfile(
          {
            checkingConfig: {
              checkingEnabled: args.checkingEnabled == null ? true : args.checkingEnabled
            },
            texts:
              args.hasTexts == null || args.hasTexts
                ? [
                    {
                      bookNum: 41,
                      chapters: [],
                      hasSource: false,
                      permissions: {}
                    },
                    {
                      bookNum: 40,
                      chapters: [],
                      hasSource: false,
                      permissions: {}
                    }
                  ]
                : [],
            userRoles:
              args.memberProjectIdSuffixes == null
                ? {}
                : { user01: args.role == null ? SFProjectRole.ParatextTranslator : args.role }
          },
          projectIdSuffix
        )
      });
    }

    this.realtimeService.addSnapshot<User>(UserDoc.COLLECTION, {
      id: 'user01',
      data: createTestUser({ sites: { sf: { projects: memberProjectIdSuffixes.map(suffix => `project${suffix}`) } } })
    });
  }

  get pageNotFound(): HTMLElement | null {
    return this.fixture.nativeElement.querySelector('app-page-not-found');
  }

  addUserToProject(projectIdSuffix: number): void {
    this.setProjectData({ memberProjectIdSuffixes: [projectIdSuffix] });
    const userDoc: UserDoc = this.realtimeService.get(UserDoc.COLLECTION, 'user01');
    userDoc.submitJson0Op(op => op.set(u => u.sites, { sf: { projects: [`project${projectIdSuffix}`] } }), false);
    tick();
  }
}
