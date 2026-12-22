import { DebugElement, ErrorHandler } from '@angular/core';
import { ComponentFixture, fakeAsync, TestBed, tick } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ActivatedRoute, Router } from '@angular/router';
import { SFProjectRole } from 'realtime-server/lib/esm/scriptureforge/models/sf-project-role';
import { of } from 'rxjs';
import { anything, capture, mock, resetCalls, verify, when } from 'ts-mockito';
import { AnonymousService } from 'xforge-common/anonymous.service';
import { AuthService } from 'xforge-common/auth.service';
import { CommandError, CommandErrorCode } from 'xforge-common/command.service';
import { DialogService } from 'xforge-common/dialog.service';
import { ErrorReportingService } from 'xforge-common/error-reporting.service';
import { I18nService } from 'xforge-common/i18n.service';
import { LocationService } from 'xforge-common/location.service';
import { OnlineStatusService } from 'xforge-common/online-status.service';
import { provideTestOnlineStatus } from 'xforge-common/test-online-status-providers';
import { TestOnlineStatusService } from 'xforge-common/test-online-status.service';
import { provideTestRealtime } from 'xforge-common/test-realtime-providers';
import { TestRealtimeService } from 'xforge-common/test-realtime.service';
import { configureTestingModule, getTestTranslocoModule } from 'xforge-common/test-utils';
import { SF_TYPE_REGISTRY } from '../core/models/sf-type-registry';
import { SFProjectService } from '../core/sf-project.service';
import { NoticeComponent } from '../shared/notice/notice.component';
import { JoinComponent, KNOWN_ERROR_CODES, SERVER_CHECK_INTERVAL_MS } from './join.component';

const mockedActivatedRoute = mock(ActivatedRoute);
const mockedAnonymousService = mock(AnonymousService);
const mockedAuthService = mock(AuthService);
const mockedDialogService = mock(DialogService);
const mockedI18nService = mock(I18nService);
const mockedLocationService = mock(LocationService);
const mockedRouter = mock(Router);
const mockErrorReportingService = mock(ErrorReportingService);
const mockedSFProjectService = mock(SFProjectService);
const mockedErrorHandler = mock(ErrorHandler);

describe('JoinComponent', () => {
  configureTestingModule(() => ({
    imports: [JoinComponent, getTestTranslocoModule(), NoticeComponent],
    providers: [
      provideTestRealtime(SF_TYPE_REGISTRY),
      provideTestOnlineStatus(),
      { provide: ActivatedRoute, useMock: mockedActivatedRoute },
      { provide: AnonymousService, useMock: mockedAnonymousService },
      { provide: AuthService, useMock: mockedAuthService },
      { provide: DialogService, useMock: mockedDialogService },
      { provide: I18nService, useMock: mockedI18nService },
      { provide: LocationService, useMock: mockedLocationService },
      { provide: OnlineStatusService, useClass: TestOnlineStatusService },
      { provide: Router, useMock: mockedRouter },
      { provide: ErrorReportingService, useMock: mockErrorReportingService },
      { provide: SFProjectService, useMock: mockedSFProjectService },
      { provide: ErrorHandler, useMock: mockedErrorHandler }
    ]
  }));

  it('check sharing link passes shareKey', fakeAsync(() => {
    new TestEnvironment({ isLoggedIn: true });

    verify(mockedSFProjectService.onlineJoinWithShareKey('abc123')).once();
    verify(mockedDialogService.message(anything())).never();
    verify(mockedRouter.navigateByUrl('/projects/project01', anything())).once();
    expect().nothing();
  }));

  it('check sharing link does not show offline error when online', fakeAsync(() => {
    const env = new TestEnvironment({ isLoggedIn: true, isOnline: true });

    // Set the online status again to trigger updateOfflineJoiningStatus a second time
    env.onlineStatus = true;
    tick();

    verify(mockedSFProjectService.onlineJoinWithShareKey(anything())).once();
    verify(mockedDialogService.message(anything())).never();
    verify(mockedDialogService.openMessage(anything())).never();
    verify(mockedRouter.navigateByUrl('/projects/project01', anything())).once();
    verify(mockedRouter.navigateByUrl('/projects', anything())).never();
    expect().nothing();
  }));

  it('check sharing link project not found', fakeAsync(() => {
    const callback = (_: TestEnvironment): void => {
      when(mockedSFProjectService.onlineJoinWithShareKey(anything())).thenReject(
        new CommandError(CommandErrorCode.NotFound, 'role_not_found')
      );
    };
    new TestEnvironment({ callback, isLoggedIn: true });

    verify(mockedDialogService.message(anything())).once();
    verify(mockedErrorHandler.handleError(anything())).never();
    verify(mockedRouter.navigateByUrl('/projects', anything())).once();
    expect().nothing();
  }));

  it('asks to connect when opened offline', fakeAsync(() => {
    const callback = (_: TestEnvironment): void => {
      when(mockedSFProjectService.onlineJoinWithShareKey(anything())).thenReject(noResponseError());
    };
    new TestEnvironment({ callback, isOnline: false, isLoggedIn: true });
    verify(mockedDialogService.openMessage('join.please_connect_to_use_link')).once();
    verify(mockedDialogService.message(anything())).never();
    verify(mockedErrorHandler.handleError(anything())).never();
    verify(mockedRouter.navigateByUrl('/projects', anything())).once();
    expect().nothing();
  }));

  it('shows only the join result when the realtime connection fails at startup but the server answers', fakeAsync(() => {
    const callback = (_: TestEnvironment): void => {
      when(mockedSFProjectService.onlineJoinWithShareKey(anything())).thenReject(
        new CommandError(CommandErrorCode.NotFound, 'project_link_is_invalid')
      );
    };
    const env = new TestEnvironment({ callback, isOnline: false, isLoggedIn: true });
    env.onlineStatus = true;

    verify(mockedDialogService.openMessage(anything())).never();
    verify(mockedDialogService.message('join.project_link_is_invalid')).once();
    verify(mockedDialogService.message(anything())).once();
    verify(mockedRouter.navigateByUrl('/projects', anything())).once();
    expect().nothing();
  }));

  it('does not show offline dialog when connection drops while joining', fakeAsync(() => {
    let rejectJoin: (reason: any) => void = () => {};
    const callback = (_: TestEnvironment): void => {
      when(mockedSFProjectService.onlineJoinWithShareKey(anything())).thenReturn(
        new Promise<string>((_, reject) => (rejectJoin = reject))
      );
    };
    const env = new TestEnvironment({ callback, isLoggedIn: true });
    verify(mockedSFProjectService.onlineJoinWithShareKey('abc123')).once();

    env.onlineStatus = false;
    env.onlineStatus = true;
    rejectJoin(new CommandError(CommandErrorCode.NotFound, 'project_link_is_invalid'));
    tick();

    verify(mockedDialogService.message('join.please_connect_to_use_link')).never();
    verify(mockedDialogService.openMessage(anything())).never();
    verify(mockedDialogService.message('join.project_link_is_invalid')).once();
    verify(mockedRouter.navigateByUrl('/projects', anything())).once();
    expect().nothing();
  }));

  it('shows the join error when a join fails while the connection is down', fakeAsync(() => {
    let rejectJoin: (reason: any) => void = () => {};
    const callback = (_: TestEnvironment): void => {
      when(mockedSFProjectService.onlineJoinWithShareKey(anything())).thenReturn(
        new Promise<string>((_, reject) => (rejectJoin = reject))
      );
    };
    const env = new TestEnvironment({ callback, isLoggedIn: true });

    env.onlineStatus = false;
    rejectJoin(new CommandError(CommandErrorCode.NotFound, 'project_link_is_invalid'));
    tick();

    verify(mockedDialogService.message('join.please_connect_to_use_link')).never();
    verify(mockedDialogService.openMessage(anything())).never();
    verify(mockedDialogService.message('join.project_link_is_invalid')).once();
    expect().nothing();
  }));

  it('asks to connect when a join fails because the connection was lost', fakeAsync(() => {
    let rejectJoin: (reason: any) => void = () => {};
    const callback = (_: TestEnvironment): void => {
      when(mockedSFProjectService.onlineJoinWithShareKey(anything())).thenReturn(
        new Promise<string>((_, reject) => (rejectJoin = reject))
      );
    };
    const env = new TestEnvironment({ callback, isLoggedIn: true });

    env.onlineStatus = false;
    rejectJoin(
      new CommandError(
        CommandErrorCode.Other,
        'Error invoking joinWithShareKey: Http failure response for /command-api/projects: 504 Gateway Timeout',
        undefined,
        504
      )
    );
    tick();

    verify(mockedDialogService.openMessage('join.please_connect_to_use_link')).once();
    verify(mockedDialogService.message(anything())).never();
    verify(mockedErrorHandler.handleError(anything())).never();
    verify(mockedRouter.navigateByUrl('/projects', anything())).once();
    expect().nothing();
  }));

  it('retries once the server can be reached when a join gets no response while the app seems online', fakeAsync(() => {
    const callback = (env: TestEnvironment): void => {
      env.serverReachable = false;
      when(mockedSFProjectService.onlineJoinWithShareKey(anything()))
        .thenReject(noResponseError())
        .thenResolve('project01');
    };
    const env = new TestEnvironment({ callback, isLoggedIn: true, offlineDialogStaysOpen: true });
    verify(mockedDialogService.openMessage('join.please_connect_to_use_link')).once();
    verify(mockedErrorHandler.handleError(anything())).never();

    // The online flag stays true throughout, so only asking the server can tell whether it is reachable
    tick(2 * SERVER_CHECK_INTERVAL_MS);
    expect(env.offlineDialogClose).not.toHaveBeenCalled();
    verify(mockedSFProjectService.onlineJoinWithShareKey(anything())).once();

    // SUT
    env.serverReachable = true;
    tick(SERVER_CHECK_INTERVAL_MS);

    expect(env.offlineDialogClose).toHaveBeenCalledTimes(1);
    verify(mockedSFProjectService.onlineJoinWithShareKey('abc123')).twice();
    verify(mockedRouter.navigateByUrl('/projects/project01', anything())).once();
    verify(mockedRouter.navigateByUrl('/projects', anything())).never();
  }));

  it('retries when the connection dropped and came back before the join request failed', fakeAsync(() => {
    let rejectJoin: (reason: any) => void = () => {};
    const callback = (_: TestEnvironment): void => {
      when(mockedSFProjectService.onlineJoinWithShareKey(anything()))
        .thenReturn(new Promise<string>((_, reject) => (rejectJoin = reject)))
        .thenResolve('project01');
    };
    const env = new TestEnvironment({ callback, isLoggedIn: true, offlineDialogStaysOpen: true });
    env.onlineStatus = false;
    env.onlineStatus = true;
    rejectJoin(noResponseError());
    tick();
    verify(mockedDialogService.openMessage('join.please_connect_to_use_link')).once();
    verify(mockedSFProjectService.onlineJoinWithShareKey(anything())).once();

    // SUT
    tick(SERVER_CHECK_INTERVAL_MS);

    expect(env.offlineDialogClose).toHaveBeenCalledTimes(1);
    verify(mockedSFProjectService.onlineJoinWithShareKey('abc123')).twice();
    verify(mockedRouter.navigateByUrl('/projects/project01', anything())).once();
  }));

  it('keeps asking to connect when the browser is online before the server can be reached', fakeAsync(() => {
    const callback = (_: TestEnvironment): void => {
      when(mockedSFProjectService.onlineJoinWithShareKey(anything()))
        .thenReject(noResponseError())
        .thenResolve('project01');
    };
    const env = new TestEnvironment({ callback, isOnline: false, isLoggedIn: true, offlineDialogStaysOpen: true });

    env.serverReachable = false;
    env.onlineStatus = true;
    expect(env.offlineDialogClose).not.toHaveBeenCalled();
    verify(mockedSFProjectService.onlineJoinWithShareKey(anything())).once();

    // SUT
    env.serverReachable = true;
    tick(SERVER_CHECK_INTERVAL_MS);

    expect(env.offlineDialogClose).toHaveBeenCalledTimes(1);
    verify(mockedDialogService.openMessage(anything())).once();
    verify(mockedSFProjectService.onlineJoinWithShareKey('abc123')).twice();
    verify(mockedRouter.navigateByUrl('/projects/project01', anything())).once();
  }));

  it('stops checking for the server once the user has left the page', fakeAsync(() => {
    const callback = (env: TestEnvironment): void => {
      env.serverReachable = false;
      when(mockedSFProjectService.onlineJoinWithShareKey(anything())).thenReject(noResponseError());
    };
    const env = new TestEnvironment({ callback, isLoggedIn: true, offlineDialogStaysOpen: true });

    // SUT
    env.fixture.destroy();
    env.serverReachable = true;
    tick(SERVER_CHECK_INTERVAL_MS);

    verify(mockedSFProjectService.onlineJoinWithShareKey(anything())).once();
    expect(env.offlineDialogClose).not.toHaveBeenCalled();
  }));

  it('closes the offline dialog and joins when the connection comes back while it is open', fakeAsync(() => {
    const callback = (_: TestEnvironment): void => {
      when(mockedSFProjectService.onlineJoinWithShareKey(anything()))
        .thenReject(noResponseError())
        .thenResolve('project01');
    };
    const env = new TestEnvironment({ callback, isOnline: false, isLoggedIn: true, offlineDialogStaysOpen: true });
    verify(mockedDialogService.openMessage('join.please_connect_to_use_link')).once();

    env.onlineStatus = true;

    expect(env.offlineDialogClose).toHaveBeenCalledTimes(1);
    verify(mockedSFProjectService.onlineJoinWithShareKey('abc123')).twice();
    verify(mockedDialogService.openMessage(anything())).once();
    verify(mockedRouter.navigateByUrl('/projects/project01', anything())).once();
    verify(mockedRouter.navigateByUrl('/projects', anything())).never();
  }));

  it('asks to connect again when the retry also gets no response', fakeAsync(() => {
    const callback = (_: TestEnvironment): void => {
      when(mockedSFProjectService.onlineJoinWithShareKey(anything()))
        .thenReject(noResponseError())
        .thenReject(noResponseError())
        .thenResolve('project01');
    };
    const env = new TestEnvironment({ callback, isOnline: false, isLoggedIn: true, offlineDialogStaysOpen: true });

    env.onlineStatus = true;
    verify(mockedDialogService.openMessage('join.please_connect_to_use_link')).twice();
    verify(mockedSFProjectService.onlineJoinWithShareKey('abc123')).twice();

    // SUT
    tick(SERVER_CHECK_INTERVAL_MS);

    expect(env.offlineDialogClose).toHaveBeenCalledTimes(2);
    verify(mockedSFProjectService.onlineJoinWithShareKey('abc123')).thrice();
    verify(mockedDialogService.message(anything())).never();
    verify(mockedRouter.navigateByUrl('/projects/project01', anything())).once();
    verify(mockedRouter.navigateByUrl('/projects', anything())).never();
  }));

  it('does not join when the connection comes back after the user closed the offline dialog', fakeAsync(() => {
    const callback = (_: TestEnvironment): void => {
      when(mockedSFProjectService.onlineJoinWithShareKey(anything())).thenReject(noResponseError());
    };
    const env = new TestEnvironment({ callback, isOnline: false, isLoggedIn: true });
    verify(mockedRouter.navigateByUrl('/projects', anything())).once();

    env.onlineStatus = true;
    tick(SERVER_CHECK_INTERVAL_MS);

    verify(mockedSFProjectService.onlineJoinWithShareKey(anything())).once();
    verify(mockedRouter.navigateByUrl('/projects', anything())).once();
    expect().nothing();
  }));

  it('reports an unrecognized server error that arrives while the app is offline', fakeAsync(() => {
    let rejectJoin: (reason: any) => void = () => {};
    const callback = (_: TestEnvironment): void => {
      when(mockedSFProjectService.onlineJoinWithShareKey(anything())).thenReturn(
        new Promise<string>((_, reject) => (rejectJoin = reject))
      );
    };
    const env = new TestEnvironment({ callback, isLoggedIn: true });

    env.onlineStatus = false;
    rejectJoin(
      new CommandError(CommandErrorCode.InternalError, 'Error invoking joinWithShareKey: boom', undefined, 500)
    );
    tick();

    verify(mockedErrorHandler.handleError(anything())).once();
    verify(mockedDialogService.message('join.please_connect_to_use_link')).never();
    verify(mockedDialogService.openMessage(anything())).never();
    expect().nothing();
  }));

  it('sets locale when not logged in', fakeAsync(() => {
    new TestEnvironment({ isLoggedIn: false, locale: 'fr' });
    verify(mockedI18nService.setLocale('fr')).once();
    expect().nothing();
  }));

  it('sets locale when not logged in and locale not supplied', fakeAsync(() => {
    new TestEnvironment({ isLoggedIn: false });
    verify(mockedI18nService.setLocale('en')).once();
    expect().nothing();
  }));

  it('does not set locale when logged in', fakeAsync(() => {
    new TestEnvironment({ isLoggedIn: true });
    verify(mockedI18nService.setLocale(anything())).never();
    expect().nothing();
  }));

  describe('Anonymous', () => {
    it('invite text shows project and role', fakeAsync(() => {
      const env = new TestEnvironment();
      const [, details] = capture(mockedI18nService.translateAndInsertTags).first();
      expect(details).toEqual({ projectName: 'Test Project' });
      expect(env.joiningText).toBeTruthy();
    }));

    it('can not join project without entering a name', fakeAsync(() => {
      const env = new TestEnvironment();

      expect(env.displayName).toBe('');
      env.click(env.submitButton);
      expect(env.isFormValid).toBe(false);
      verify(mockedAnonymousService.generateAccount(anything(), anything(), anything())).never();

      env.displayName = 'Test Name';
      expect(env.isFormValid).toBe(true);
      env.click(env.submitButton);
      verify(mockedAnonymousService.generateAccount(anything(), anything(), anything())).once();
    }));

    it('can join a project and log in', fakeAsync(() => {
      when(mockedAnonymousService.generateAccount(anything(), anything(), anything())).thenCall(() => {
        when(mockedAuthService.isLoggedIn).thenResolve(true);
      });
      const env = new TestEnvironment();

      env.displayName = 'Test Name';
      env.click(env.submitButton);
      tick();
      verify(mockedRouter.navigateByUrl('/projects/project01', anything())).once();
      expect().nothing();
    }));

    it('joins once the connection comes back when it is lost after creating the account', fakeAsync(() => {
      when(mockedAnonymousService.generateAccount(anything(), anything(), anything())).thenCall(() => {
        when(mockedAuthService.isLoggedIn).thenResolve(true);
      });
      let resolveRetry: (projectId: string) => void = () => {};
      const callback = (_: TestEnvironment): void => {
        when(mockedSFProjectService.onlineJoinWithShareKey(anything()))
          .thenReject(noResponseError())
          .thenReturn(new Promise<string>(resolve => (resolveRetry = resolve)));
      };
      const env = new TestEnvironment({ callback, offlineDialogStaysOpen: true });
      env.displayName = 'Test Name';
      env.click(env.submitButton);
      env.onlineStatus = false;
      verify(mockedDialogService.openMessage('join.please_connect_to_use_link')).once();

      // SUT
      env.onlineStatus = true;

      expect(env.offlineDialogClose).toHaveBeenCalledTimes(1);
      verify(mockedSFProjectService.onlineJoinWithShareKey('abc123')).twice();
      expect(env.submitButton.nativeElement.disabled).withContext('retrying').toBeTrue();

      resolveRetry('project01');
      tick();
      verify(mockedAnonymousService.generateAccount(anything(), anything(), anything())).once();
      verify(mockedRouter.navigateByUrl('/projects/project01', anything())).once();
      verify(mockedRouter.navigateByUrl('/projects', anything())).never();
    }));

    it('redirect to home when using an invalid share link', fakeAsync(() => {
      const callback = (_: TestEnvironment): void => {
        when(mockedAnonymousService.checkShareKey(anything())).thenReject(
          new CommandError(CommandErrorCode.NotFound, 'key_expired')
        );
      };
      new TestEnvironment({ callback });

      verify(mockedDialogService.message(anything())).once();
      verify(mockedErrorHandler.handleError(anything())).never();
      verify(mockedLocationService.go('/')).once();
      expect().nothing();
    }));

    it('redirect to home when using an invalid share link', fakeAsync(() => {
      for (const errorCode of KNOWN_ERROR_CODES) {
        resetCalls(mockedDialogService);
        resetCalls(mockedLocationService);
        const errorMessage = `Error invoking joinWithShareKey ${errorCode}`;
        const callback = (_: TestEnvironment): void => {
          when(mockedAnonymousService.checkShareKey(anything())).thenReject(
            new CommandError(CommandErrorCode.NotFound, errorMessage)
          );
        };
        new TestEnvironment({ callback });

        verify(mockedDialogService.message(anything())).once();
        verify(mockedErrorHandler.handleError(anything())).never();
        verify(mockedLocationService.go('/')).once();
      }
      expect().nothing();
    }));

    it('redirect to home on unknown error', fakeAsync(() => {
      const callback = (_: TestEnvironment): void => {
        when(mockedAnonymousService.checkShareKey(anything())).thenReject(
          new CommandError(CommandErrorCode.NotFound, 'unknown')
        );
      };
      new TestEnvironment({ callback });
      verify(mockedErrorHandler.handleError(anything())).once();
      verify(mockedLocationService.go('/')).once();
      expect().nothing();
    }));

    it('disables form fields when joining', fakeAsync(() => {
      const env = new TestEnvironment();

      env.displayName = 'Test Name';
      expect(env.submitButton.nativeElement.disabled).toBeFalse();
      env.click(env.submitButton);
      expect(env.submitButton.nativeElement.disabled).toBeTrue();
    }));

    it('show dialog and enable form fields when joining fails', fakeAsync(() => {
      const env = new TestEnvironment();

      env.displayName = 'Test Name';
      env.click(env.submitButton);
      expect(env.submitButton.nativeElement.disabled).toBeTrue();
      tick();
      env.fixture.detectChanges();
      verify(mockedDialogService.message(anything(), anything())).once();
      expect(env.submitButton.nativeElement.disabled).toBeFalse();
    }));

    it('disable and enable form when online state changes', fakeAsync(() => {
      const env = new TestEnvironment();

      expect(env.offlineNotice).withContext('init').toBeFalsy();
      expect(env.displayNameInput.nativeElement.disabled).withContext('init').toBeFalse();
      expect(env.submitButton.nativeElement.disabled).withContext('init').toBeFalse();

      env.onlineStatus = false;
      expect(env.offlineNotice).withContext('offline').toBeTruthy();
      expect(env.displayNameInput.nativeElement.disabled).withContext('offline').toBeTrue();
      expect(env.submitButton.nativeElement.disabled).withContext('offline').toBeTrue();

      env.onlineStatus = true;
      expect(env.offlineNotice).withContext('online').toBeFalsy();
      expect(env.displayNameInput.nativeElement.disabled).withContext('online').toBeFalse();
      expect(env.submitButton.nativeElement.disabled).withContext('online').toBeFalse();
    }));

    it('checks the share key once the connection comes back', fakeAsync(() => {
      const env = new TestEnvironment({ isOnline: false });
      verify(mockedAnonymousService.checkShareKey(anything())).never();
      expect(env.offlineNotice).withContext('offline').toBeTruthy();
      expect(env.submitButton.nativeElement.disabled).withContext('offline').toBeTrue();

      env.onlineStatus = true;
      env.onlineStatus = false;
      env.onlineStatus = true;

      verify(mockedAnonymousService.checkShareKey('abc123')).once();
      verify(mockedDialogService.openMessage(anything())).never();
      expect(env.offlineNotice).withContext('online').toBeFalsy();
      expect(env.submitButton.nativeElement.disabled).withContext('online').toBeFalse();
    }));
  });
});

/** The error a command gets when its request receives no response, e.g. while offline. */
function noResponseError(): CommandError {
  return new CommandError(
    CommandErrorCode.Other,
    'Error invoking joinWithShareKey: Http failure response for /command-api/projects: 0 Unknown Error',
    undefined,
    0
  );
}

interface TestEnvironmentConstructorArgs {
  isOnline?: boolean;
  isLoggedIn?: boolean;
  shareKey?: string;
  locale?: string;
  /** Whether the "please connect" dialog stays open until the component closes it, rather than closing at once. */
  offlineDialogStaysOpen?: boolean;
  callback?: (env: TestEnvironment) => void;
}

class TestEnvironment {
  readonly component: JoinComponent;
  readonly fixture: ComponentFixture<JoinComponent>;
  readonly realtimeService: TestRealtimeService = TestBed.inject<TestRealtimeService>(TestRealtimeService);
  readonly testOnlineStatusService: TestOnlineStatusService = TestBed.inject(
    OnlineStatusService
  ) as TestOnlineStatusService;
  readonly offlineDialogClose: jasmine.Spy = jasmine.createSpy('close');
  /** Whether the server answers a ping, which can differ from the online status. By default, whenever online. */
  serverReachable?: boolean;

  constructor({
    isOnline = true,
    isLoggedIn = false,
    shareKey = 'abc123',
    locale,
    offlineDialogStaysOpen = false,
    callback
  }: TestEnvironmentConstructorArgs = {}) {
    when(mockedActivatedRoute.params).thenReturn(of({ shareKey, locale }));
    when(mockedAuthService.currentUserId).thenReturn(isLoggedIn ? 'user01' : undefined);
    if (isLoggedIn) {
      when(mockedAuthService.isLoggedIn).thenResolve(true);
    }
    when(mockedSFProjectService.onlineJoinWithShareKey(anything())).thenResolve('project01');
    when(mockedDialogService.message(anything())).thenResolve();
    when(mockedDialogService.openMessage(anything())).thenCall(() => {
      let closed: () => void = () => {};
      const result = offlineDialogStaysOpen ? new Promise<void>(resolve => (closed = resolve)) : Promise.resolve();
      this.offlineDialogClose.and.callFake(() => closed());
      return { dialogRef: { close: this.offlineDialogClose }, result };
    });
    this.testOnlineStatusService.setIsOnline(isOnline);
    this.testOnlineStatusService.checkOnline = async () =>
      this.serverReachable ?? this.testOnlineStatusService.isOnline;
    when(mockedLocationService.origin).thenReturn('/');
    when(mockedAnonymousService.checkShareKey(anything())).thenResolve({
      shareKey,
      role: SFProjectRole.CommunityChecker,
      projectName: 'Test Project'
    });
    when(mockedI18nService.localizeRole(anything())).thenCall(r => r);

    if (callback != null) {
      callback(this);
    }

    this.fixture = TestBed.createComponent(JoinComponent);
    this.component = this.fixture.componentInstance;
    tick();
    this.fixture.detectChanges();
    tick();
    this.fixture.detectChanges();
  }

  click(element: DebugElement): void {
    element.nativeElement.click();
    this.fixture.detectChanges();
  }

  get isFormValid(): boolean {
    return this.component.name.valid;
  }

  get joiningText(): DebugElement {
    return this.fixture.debugElement.query(By.css('h1'));
  }

  get displayName(): string {
    return this.displayNameInput.nativeElement.value;
  }

  set displayName(name: string) {
    const inputElem: HTMLInputElement = this.displayNameInput.nativeElement;
    inputElem.value = name;
    inputElem.dispatchEvent(new Event('input'));
    inputElem.dispatchEvent(new Event('change'));
  }
  get displayNameInput(): DebugElement {
    return this.fixture.debugElement.query(By.css('mat-form-field input'));
  }

  get submitButton(): DebugElement {
    return this.fixture.debugElement.query(By.css('button[type="submit"]'));
  }

  get offlineNotice(): DebugElement {
    return this.fixture.debugElement.query(By.css('app-notice'));
  }

  set onlineStatus(hasConnection: boolean) {
    this.testOnlineStatusService.setIsOnline(hasConnection);
    tick();
    this.fixture.detectChanges();
  }
}
