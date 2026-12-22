import { Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, Params, Router, RouterStateSnapshot, UrlTree } from '@angular/router';
import { createTestUser } from 'realtime-server/lib/esm/common/models/user-test-data';
import { SystemRole } from 'realtime-server/lib/esm/common/models/system-role';
import { SFProjectRole } from 'realtime-server/lib/esm/scriptureforge/models/sf-project-role';
import { createTestProjectProfile } from 'realtime-server/lib/esm/scriptureforge/models/sf-project-test-data';
import { firstValueFrom, of } from 'rxjs';
import { anything, mock, verify, when } from 'ts-mockito';
import { AuthGuard } from 'xforge-common/auth.guard';
import { AuthService } from 'xforge-common/auth.service';
import { UserDoc } from 'xforge-common/models/user-doc';
import { OnlineStatusService } from 'xforge-common/online-status.service';
import { provideTestOnlineStatus } from 'xforge-common/test-online-status-providers';
import { TestOnlineStatusService } from 'xforge-common/test-online-status.service';
import { configureTestingModule } from 'xforge-common/test-utils';
import { UserService } from 'xforge-common/user.service';
import { SFProjectProfileDoc } from '../core/models/sf-project-profile-doc';
import { SFProjectService } from '../core/sf-project.service';
import {
  CheckingAuthGuard,
  DraftNavigationAuthGuard,
  ProjectAuthGuard,
  ProjectMembershipChecker,
  RouterGuard,
  SettingsAuthGuard,
  SyncAuthGuard,
  TranslateAuthGuard,
  UsersAuthGuard
} from './project-router.guard';

const mockedAuthGuard = mock(AuthGuard);
const mockedAuthService = mock(AuthService);
const mockedProjectService = mock(SFProjectService);
const mockedUserService = mock(UserService);

describe('DraftNavigationAuthGuard', () => {
  configureTestingModule(() => ({
    providers: [
      { provide: AuthGuard, useMock: mockedAuthGuard },
      { provide: AuthService, useMock: mockedAuthService },
      { provide: SFProjectService, useMock: mockedProjectService },
      { provide: UserService, useMock: mockedUserService },
      provideTestOnlineStatus(),
      { provide: OnlineStatusService, useClass: TestOnlineStatusService }
    ]
  }));

  it('can navigate away when no changes', async () => {
    // navigate away
    const env = new DraftNavigationTestEnvironment();
    expect(await env.service.canDeactivate({ confirmLeave: () => Promise.resolve(true) })).toBe(true);
  });

  it('can shows prompt and stay on page', async () => {
    // navigate away
    const env = new DraftNavigationTestEnvironment();
    expect(await env.service.canDeactivate({ confirmLeave: () => Promise.resolve(false) })).toBe(false);
  });
});

describe('SyncAuthGuard', () => {
  configureTestingModule(() => ({
    providers: [
      { provide: AuthGuard, useMock: mockedAuthGuard },
      { provide: AuthService, useMock: mockedAuthService },
      { provide: SFProjectService, useMock: mockedProjectService },
      { provide: UserService, useMock: mockedUserService },
      provideTestOnlineStatus(),
      { provide: OnlineStatusService, useClass: TestOnlineStatusService }
    ]
  }));

  it('administrators can access sync', async () => {
    // navigate away
    const env = new GuardTestEnvironment(SyncAuthGuard, false);
    expect(
      env.service.check({
        data: createTestProjectProfile({ userRoles: { user01: SFProjectRole.ParatextAdministrator } })
      } as SFProjectProfileDoc)
    ).toBe(true);
  });

  it('translators can access sync', async () => {
    // navigate away
    const env = new GuardTestEnvironment(SyncAuthGuard, false);
    expect(
      env.service.check({
        data: createTestProjectProfile({ userRoles: { user01: SFProjectRole.ParatextTranslator } })
      } as SFProjectProfileDoc)
    ).toBe(true);
  });

  it('consultants cannot access sync', async () => {
    // navigate away
    const env = new GuardTestEnvironment(SyncAuthGuard, false);
    expect(
      env.service.check({
        data: createTestProjectProfile({ userRoles: { user01: SFProjectRole.ParatextConsultant } })
      } as SFProjectProfileDoc)
    ).toBe(false);
  });

  it('serval administrators can access sync on resources they have read access to', async () => {
    const env = new GuardTestEnvironment(SyncAuthGuard, true);
    expect(
      env.service.check({
        data: createTestProjectProfile({
          userRoles: { user01: SFProjectRole.ParatextObserver },
          paratextId: 'ResourceResource'
        })
      } as SFProjectProfileDoc)
    ).toBe(true);
  });

  it('serval administrators can access sync on projects they are not a member of', async () => {
    const env = new GuardTestEnvironment(SyncAuthGuard, true);
    expect(
      env.service.check({
        data: createTestProjectProfile({ userRoles: {} })
      } as SFProjectProfileDoc)
    ).toBe(true);
  });
});

// SettingsAuthGuard and UsersAuthGuard share the same access rule
for (const guardType of [SettingsAuthGuard, UsersAuthGuard]) {
  describe(guardType.name, () => {
    configureTestingModule(() => ({
      providers: [
        { provide: AuthGuard, useMock: mockedAuthGuard },
        { provide: AuthService, useMock: mockedAuthService },
        { provide: SFProjectService, useMock: mockedProjectService },
        { provide: UserService, useMock: mockedUserService },
        provideTestOnlineStatus(),
        { provide: OnlineStatusService, useClass: TestOnlineStatusService }
      ]
    }));

    it('administrators can access', async () => {
      const env = new GuardTestEnvironment(guardType, false);
      expect(
        env.service.check({
          data: createTestProjectProfile({ userRoles: { user01: SFProjectRole.ParatextAdministrator } })
        } as SFProjectProfileDoc)
      ).toBe(true);
    });

    it('translators cannot access', async () => {
      const env = new GuardTestEnvironment(guardType, false);
      expect(
        env.service.check({
          data: createTestProjectProfile({ userRoles: { user01: SFProjectRole.ParatextTranslator } })
        } as SFProjectProfileDoc)
      ).toBe(false);
    });

    it('serval administrators can access on projects they are not a member of', async () => {
      const env = new GuardTestEnvironment(guardType, true);
      expect(
        env.service.check({
          data: createTestProjectProfile({ userRoles: {} })
        } as SFProjectProfileDoc)
      ).toBe(true);
    });
  });
}

describe('RouterGuard canActivate', () => {
  configureTestingModule(() => ({
    providers: [
      { provide: AuthGuard, useMock: mockedAuthGuard },
      { provide: AuthService, useMock: mockedAuthService },
      { provide: SFProjectService, useMock: mockedProjectService },
      { provide: UserService, useMock: mockedUserService },
      provideTestOnlineStatus(),
      { provide: OnlineStatusService, useClass: TestOnlineStatusService }
    ]
  }));

  it('allows a project administrator', async () => {
    const env = new CanActivateTestEnvironment({ memberOf: ['project01'], role: SFProjectRole.ParatextAdministrator });
    expect(await env.canActivate(UsersAuthGuard)).toBe(true);
  });

  it('redirects a project member without access to the project', async () => {
    const env = new CanActivateTestEnvironment({ memberOf: ['project01'], role: SFProjectRole.ParatextTranslator });
    expectRedirect(await env.canActivate(UsersAuthGuard), '/projects/project01');
  });

  it('redirects a user who is not on the project to my projects without reading the project', async () => {
    const env = new CanActivateTestEnvironment({ memberOf: [] });
    expectRedirect(await env.canActivate(UsersAuthGuard), '/projects');
    // The realtime server denies the read, which would show an error dialog
    verify(mockedProjectService.getProfile(anything())).never();
  });

  it('allows a serval administrator who is not on the project', async () => {
    const env = new CanActivateTestEnvironment({ memberOf: [], servalAdmin: true });
    expect(await env.canActivate(UsersAuthGuard)).toBe(true);
  });

  it('redirects to my projects when the project does not exist', async () => {
    const env = new CanActivateTestEnvironment({ memberOf: [], servalAdmin: true, projectExists: false });
    expectRedirect(await env.canActivate(UsersAuthGuard), '/projects');
  });

  it('refuses without redirecting when not logged in', async () => {
    const env = new CanActivateTestEnvironment({ memberOf: ['project01'], loggedIn: false });
    expect(await env.canActivate(UsersAuthGuard)).toBe(false);
    verify(mockedProjectService.getProfile(anything())).never();
  });

  it('redirects a project member without community checking access to the project', async () => {
    const env = new CanActivateTestEnvironment({ memberOf: ['project01'], role: SFProjectRole.Commenter });
    expectRedirect(await env.canActivate(CheckingAuthGuard), '/projects/project01');
  });

  it('redirects a user who is not on the project away from translate', async () => {
    const env = new CanActivateTestEnvironment({ memberOf: [] });
    expectRedirect(await env.canActivate(TranslateAuthGuard), '/projects');
  });

  it('allows a user added to the project while the app was closed, whose cached user doc does not list it', async () => {
    const env = new CanActivateTestEnvironment({
      memberOf: [],
      memberOfOnServer: ['project01'],
      role: SFProjectRole.ParatextTranslator
    });
    expect(await env.canActivate(TranslateAuthGuard)).toBe(true);
  });

  it('redirects a user removed while the app was closed, whose cached user doc still lists the project', async () => {
    const env = new CanActivateTestEnvironment({ memberOf: ['project01'], profileError: READ_DENIED_ERROR });
    expectRedirect(await env.canActivate(TranslateAuthGuard), '/projects');
    expect(await firstValueFrom(TestBed.inject(SyncAuthGuard).allowTransition('project01'))).toBe(false);
  });

  it('does not hide other errors reading the project', async () => {
    const env = new CanActivateTestEnvironment({ memberOf: ['project01'], profileError: new Error('other') });
    await expectAsync(env.canActivate(TranslateAuthGuard)).toBeRejectedWithError('other');
  });

  it('does not show navigation to a project the user is not on', async () => {
    new CanActivateTestEnvironment({ memberOf: [] });
    expect(await firstValueFrom(TestBed.inject(SyncAuthGuard).allowTransition('project01'))).toBe(false);
    verify(mockedProjectService.getProfile(anything())).never();
  });
});

describe('ProjectAuthGuard', () => {
  configureTestingModule(() => ({
    providers: [
      { provide: AuthGuard, useMock: mockedAuthGuard },
      { provide: AuthService, useMock: mockedAuthService },
      { provide: SFProjectService, useMock: mockedProjectService },
      { provide: UserService, useMock: mockedUserService },
      provideTestOnlineStatus(),
      { provide: OnlineStatusService, useClass: TestOnlineStatusService }
    ]
  }));

  it('allows a user who is on the project', async () => {
    const env = new ProjectAuthTestEnvironment({ memberOf: ['project01'] });
    expect(await env.canActivate()).toBe(true);
    expect(env.fetchCount).toBe(0);
  });

  it('redirects a user who is not on the project to my projects', async () => {
    const env = new ProjectAuthTestEnvironment({ memberOf: [] });
    expectRedirect(await env.canActivate(), '/projects');
    expect(env.fetchCount).toBe(1);
  });

  it('allows a user who has just joined the project before the local user doc lists it', async () => {
    const env = new ProjectAuthTestEnvironment({ memberOf: [], memberOfOnServer: ['project01'] });
    expect(await env.canActivate()).toBe(true);
    expect(env.fetchCount).toBe(1);
  });

  it('redirects a user removed while the app was closed, whose cached user doc still lists the project', async () => {
    const env = new ProjectAuthTestEnvironment({ memberOf: ['project01'], profileError: READ_DENIED_ERROR });
    expectRedirect(await env.canActivate(), '/projects');
  });

  it('allows a user who is on the project without reading it when offline', async () => {
    const env = new ProjectAuthTestEnvironment({ memberOf: ['project01'] });
    (TestBed.inject(OnlineStatusService) as TestOnlineStatusService).setIsOnline(false);
    expect(await env.canActivate()).toBe(true);
    // Offline, reading a project that is not in IndexedDB never finishes
    verify(mockedProjectService.getProfile(anything())).never();
  });

  it('redirects without fetching the user doc when offline', async () => {
    const env = new ProjectAuthTestEnvironment({ memberOf: [], memberOfOnServer: ['project01'] });
    (TestBed.inject(OnlineStatusService) as TestOnlineStatusService).setIsOnline(false);
    expectRedirect(await env.canActivate(), '/projects');
    expect(env.fetchCount).toBe(0);
  });

  it('decides from the local user doc when the server does not answer the fetch', async () => {
    const env = new ProjectAuthTestEnvironment({ memberOf: [], memberOfOnServer: ['project01'], fetchHangs: true });
    TestBed.inject(ProjectMembershipChecker).fetchTimeoutMs = 10;
    expectRedirect(await env.canActivate(), '/projects');
    expect(env.fetchCount).toBe(1);
  });

  it('refuses without redirecting when not logged in', async () => {
    const env = new ProjectAuthTestEnvironment({ memberOf: ['project01'], loggedIn: false });
    expect(await env.canActivate()).toBe(false);
  });

  it('redirects an old sharing link to joining the project, before logging in', async () => {
    const env = new ProjectAuthTestEnvironment({ memberOf: [], loggedIn: false });
    expectRedirect(await env.canActivate({ sharing: 'true', shareKey: 'shareKey01' }), '/join/shareKey01');
    verify(mockedAuthGuard.canActivate(anything(), anything())).never();
  });

  it('treats an old sharing link without a share key as a plain project link', async () => {
    const env = new ProjectAuthTestEnvironment({ memberOf: [] });
    expectRedirect(await env.canActivate({ sharing: 'true' }), '/projects');
  });
});

interface StubbedCurrentUser {
  fetchCount: number;
}

/**
 * Stubs the current user doc. Its local data lists memberOf, and fetching it from the server replaces that with
 * memberOfOnServer, or never finishes when fetchHangs is set.
 */
function stubCurrentUser({
  memberOf,
  memberOfOnServer,
  fetchHangs = false
}: {
  memberOf: string[];
  memberOfOnServer: string[];
  fetchHangs?: boolean;
}): StubbedCurrentUser {
  const stub: StubbedCurrentUser = { fetchCount: 0 };
  const userDoc = {
    data: createTestUser({ sites: { sf: { projects: memberOf } } }),
    onlineFetch: async () => {
      stub.fetchCount++;
      if (fetchHangs) {
        // Like a fetch over a websocket that the server never answers
        await new Promise<void>(() => {});
      }
      userDoc.data = createTestUser({ sites: { sf: { projects: memberOfOnServer } } });
    }
  };
  when(mockedUserService.getCurrentUser()).thenResolve(userDoc as unknown as UserDoc);
  return stub;
}

/** Expects a redirect to the URL that leaves it to the router whether to replace the current history entry. */
function expectRedirect(result: boolean | UrlTree, url: string): void {
  expect(result).toBeInstanceOf(UrlTree);
  expect(TestBed.inject(Router).serializeUrl(result as UrlTree)).toEqual(url);
}

/** The error ShareDB gives when the realtime server does not let the user read the project. */
const READ_DENIED_ERROR = new Error('403: Permission denied (read), collection: sf_projects, docId: project01');

class ProjectAuthTestEnvironment {
  private readonly currentUser: StubbedCurrentUser;

  constructor({
    memberOf,
    memberOfOnServer = memberOf,
    loggedIn = true,
    fetchHangs = false,
    profileError
  }: {
    memberOf: string[];
    memberOfOnServer?: string[];
    loggedIn?: boolean;
    fetchHangs?: boolean;
    profileError?: Error;
  }) {
    if (profileError != null) {
      when(mockedProjectService.getProfile('project01')).thenReject(profileError);
    } else {
      when(mockedProjectService.getProfile('project01')).thenResolve({ id: 'project01' } as SFProjectProfileDoc);
    }
    when(mockedAuthGuard.canActivate(anything(), anything())).thenReturn(of(loggedIn));
    this.currentUser = stubCurrentUser({ memberOf, memberOfOnServer, fetchHangs });
  }

  get fetchCount(): number {
    return this.currentUser.fetchCount;
  }

  canActivate(queryParams: Params = {}): Promise<boolean | UrlTree> {
    const snapshot = new ActivatedRouteSnapshot();
    snapshot.params = { projectId: 'project01' };
    snapshot.queryParams = queryParams;
    return firstValueFrom(TestBed.inject(ProjectAuthGuard).canActivate(snapshot, {} as RouterStateSnapshot));
  }
}

class CanActivateTestEnvironment {
  constructor({
    memberOf,
    memberOfOnServer = memberOf,
    role,
    servalAdmin = false,
    projectExists = true,
    loggedIn = true,
    profileError
  }: {
    memberOf: string[];
    memberOfOnServer?: string[];
    role?: SFProjectRole;
    servalAdmin?: boolean;
    projectExists?: boolean;
    loggedIn?: boolean;
    profileError?: Error;
  }) {
    when(mockedAuthGuard.canActivate(anything(), anything())).thenReturn(of(loggedIn));
    when(mockedAuthGuard.allowTransition()).thenReturn(of(loggedIn));
    when(mockedAuthService.currentUserRoles).thenReturn(servalAdmin ? [SystemRole.ServalAdmin] : [SystemRole.User]);
    when(mockedUserService.currentUserId).thenReturn('user01');
    stubCurrentUser({ memberOf, memberOfOnServer });
    when(mockedProjectService.getProfile('project01')).thenResolve({
      id: 'project01',
      data: projectExists ? createTestProjectProfile({ userRoles: role == null ? {} : { user01: role } }) : undefined
    } as SFProjectProfileDoc);
    if (profileError != null) {
      when(mockedProjectService.getProfile('project01')).thenReject(profileError);
    }
  }

  canActivate(guardType: Type<RouterGuard>): Promise<boolean | UrlTree> {
    const snapshot = new ActivatedRouteSnapshot();
    snapshot.params = { projectId: 'project01' };
    return firstValueFrom(TestBed.inject(guardType).canActivate(snapshot, {} as RouterStateSnapshot));
  }
}

class DraftNavigationTestEnvironment {
  service: DraftNavigationAuthGuard;
  constructor() {
    this.service = TestBed.inject(DraftNavigationAuthGuard);
  }
}

class GuardTestEnvironment<T> {
  service: T;
  constructor(guardType: Type<T>, servalAdmin: boolean) {
    this.service = TestBed.inject(guardType);
    when(mockedUserService.currentUserId).thenReturn('user01');
    when(mockedAuthService.currentUserRoles).thenReturn(servalAdmin ? [SystemRole.ServalAdmin] : [SystemRole.User]);
  }
}
