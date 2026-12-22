import { inject, Injectable } from '@angular/core';
import { ActivatedRouteSnapshot, CanDeactivate, Router, RouterStateSnapshot, UrlTree } from '@angular/router';
import { Operation } from 'realtime-server/lib/esm/common/models/project-rights';
import { SF_PROJECT_RIGHTS, SFProjectDomain } from 'realtime-server/lib/esm/scriptureforge/models/sf-project-rights';
import { from, Observable, of } from 'rxjs';
import { map, switchMap } from 'rxjs/operators';
import { AuthGuard } from 'xforge-common/auth.guard';
import { OnlineStatusService } from 'xforge-common/online-status.service';
import { isReadDeniedError } from 'xforge-common/realtime-remote-store';
import { UserService } from 'xforge-common/user.service';
import { SFProjectProfileDoc } from '../core/models/sf-project-profile-doc';
import { PermissionsService } from '../core/permissions.service';
import { SFProjectService } from '../core/sf-project.service';

/**
 * Gets the project profile, or undefined if the realtime server denies reading it. That happens when the user was
 * removed from the project while the app was closed or offline, and the user doc from IndexedDB still lists it.
 */
async function getProfileUnlessDenied(
  projectService: SFProjectService,
  projectId: string
): Promise<SFProjectProfileDoc | undefined> {
  try {
    return await projectService.getProfile(projectId);
  } catch (error) {
    if (isReadDeniedError(error)) {
      return undefined;
    }
    throw error;
  }
}

/**
 * Whether the current user is on a project, according to their user doc. The user doc is read from IndexedDB before the
 * server answers, so it can miss a project the user was added to while the app was closed, or one they have just joined
 * or connected (which opens the project as soon as the server has added the user). So when the local user doc does not
 * list the project and the app is online, the user doc is fetched before deciding.
 *
 * A project that the local user doc does list is not checked with the server, so that opening a project does not wait
 * for a request. The user may since have been removed from it, so callers must handle being denied reading the project.
 */
@Injectable({
  providedIn: 'root'
})
export class ProjectMembershipChecker {
  /**
   * A fetch waits until the websocket can send, which never happens on a stalled connection that still counts as
   * online. Past this, the local user doc decides, so that the navigation does not hang on a blank page. On a slow
   * connection, a fetch while the app starts has to wait for the websocket to connect first, which can take several
   * round trips of 2 s each.
   */
  fetchTimeoutMs = 10_000;

  constructor(
    private readonly permissionsService: PermissionsService,
    private readonly userService: UserService,
    private readonly onlineStatusService: OnlineStatusService
  ) {}

  async isUserOnProject(projectId: string): Promise<boolean> {
    if (await this.permissionsService.isUserOnProject(projectId)) {
      return true;
    }
    if (!this.onlineStatusService.isOnline) {
      return false;
    }
    const userDoc = await this.userService.getCurrentUser();
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      // A failed fetch leaves the local user doc to decide
      userDoc.onlineFetch().catch(() => {}),
      new Promise<void>(resolve => (timer = setTimeout(resolve, this.fetchTimeoutMs)))
    ]);
    clearTimeout(timer);
    return await this.permissionsService.isUserOnProject(projectId);
  }
}

export abstract class RouterGuard {
  private readonly membershipChecker = inject(ProjectMembershipChecker);

  constructor(
    protected readonly authGuard: AuthGuard,
    protected readonly projectService: SFProjectService,
    protected readonly permissionsService: PermissionsService,
    protected readonly router: Router
  ) {}

  /**
   * Redirects instead of only refusing, on every navigation. Refusing the first navigation of the app (a pasted or
   * bookmarked URL) leaves a blank page, and so does going Back to a page that is no longer accessible. In-app links
   * only lead to pages the user may open, so redirecting them too costs nothing. Users who cannot read the project go
   * to My projects, and users who are on the project but may not open this page go to the project, which forwards them
   * to a page they can use, if there is one.
   *
   * The redirects are plain URL trees because the router then replaces the refused URL in the history when the browser
   * is already on it (first navigation, Back), and keeps the page the user came from when following an in-app link.
   */
  canActivate(next: ActivatedRouteSnapshot, state: RouterStateSnapshot): Observable<boolean | UrlTree> {
    const projectId = 'projectId' in next.params ? next.params['projectId'] : '';
    return this.authGuard
      .canActivate(next, state)
      .pipe(switchMap(isLoggedIn => (isLoggedIn ? from(this.checkProject(projectId)) : of(false))));
  }

  allowTransition(projectId: string): Observable<boolean> {
    return this.authGuard.allowTransition().pipe(
      switchMap(isLoggedIn => {
        if (isLoggedIn) {
          return from(this.getReadableProfile(projectId)).pipe(
            map(projectDoc => projectDoc != null && this.check(projectDoc))
          );
        }
        return of(false);
      })
    );
  }

  abstract check(project: SFProjectProfileDoc): boolean;

  private async checkProject(projectId: string): Promise<boolean | UrlTree> {
    const projectDoc: SFProjectProfileDoc | undefined = await this.getReadableProfile(projectId);
    if (projectDoc?.data == null) {
      return this.router.createUrlTree(['/projects']);
    }
    return this.check(projectDoc) || this.router.createUrlTree(['/projects', projectId]);
  }

  /**
   * Gets the project profile, or undefined if the realtime server would deny reading it. Subscribing to a project the
   * user cannot read fails with a permission error that is shown to the user, so it is not attempted.
   */
  private async getReadableProfile(projectId: string): Promise<SFProjectProfileDoc | undefined> {
    const canRead: boolean =
      this.permissionsService.isServalAdmin ||
      this.permissionsService.isSystemAdmin ||
      (await this.membershipChecker.isUserOnProject(projectId));
    return canRead ? await getProfileUnlessDenied(this.projectService, projectId) : undefined;
  }
}

@Injectable({
  providedIn: 'root'
})
export class SettingsAuthGuard extends RouterGuard {
  constructor(
    authGuard: AuthGuard,
    projectService: SFProjectService,
    permissionsService: PermissionsService,
    router: Router
  ) {
    super(authGuard, projectService, permissionsService, router);
  }

  check(projectDoc: SFProjectProfileDoc): boolean {
    return this.permissionsService.canAccessProjectSettings(projectDoc);
  }
}

@Injectable({
  providedIn: 'root'
})
export class UsersAuthGuard extends SettingsAuthGuard {}

@Injectable({
  providedIn: 'root'
})
export class SyncAuthGuard extends RouterGuard {
  constructor(
    authGuard: AuthGuard,
    projectService: SFProjectService,
    permissionsService: PermissionsService,
    router: Router
  ) {
    super(authGuard, projectService, permissionsService, router);
  }

  check(projectDoc: SFProjectProfileDoc): boolean {
    return this.permissionsService.canAccessSync(projectDoc);
  }
}

@Injectable({
  providedIn: 'root'
})
export class NmtDraftAuthGuard extends RouterGuard {
  constructor(
    authGuard: AuthGuard,
    projectService: SFProjectService,
    permissionsService: PermissionsService,
    router: Router,
    private userService: UserService
  ) {
    super(authGuard, projectService, permissionsService, router);
  }

  check(projectDoc: SFProjectProfileDoc): boolean {
    if (projectDoc.data == null) {
      return false;
    }

    return SF_PROJECT_RIGHTS.hasRight(
      projectDoc.data,
      this.userService.currentUserId,
      SFProjectDomain.Texts,
      Operation.Edit
    );
  }
}

@Injectable({
  providedIn: 'root'
})
export class CheckingAuthGuard extends RouterGuard {
  constructor(
    authGuard: AuthGuard,
    projectService: SFProjectService,
    permissionsService: PermissionsService,
    router: Router
  ) {
    super(authGuard, projectService, permissionsService, router);
  }

  check(projectDoc: SFProjectProfileDoc): boolean {
    return this.permissionsService.canAccessCommunityChecking(projectDoc);
  }
}

@Injectable({
  providedIn: 'root'
})
export class TranslateAuthGuard extends RouterGuard {
  constructor(
    authGuard: AuthGuard,
    projectService: SFProjectService,
    permissionsService: PermissionsService,
    router: Router
  ) {
    super(authGuard, projectService, permissionsService, router);
  }

  check(projectDoc: SFProjectProfileDoc): boolean {
    return this.permissionsService.canAccessTranslate(projectDoc);
  }
}

/**
 * Guards the project page, which forwards to a page of the project, so that a user who is not on the project (or who
 * mistyped its id) is sent to My projects instead of being left on a blank page.
 */
@Injectable({
  providedIn: 'root'
})
export class ProjectAuthGuard {
  constructor(
    private readonly authGuard: AuthGuard,
    private readonly membershipChecker: ProjectMembershipChecker,
    private readonly projectService: SFProjectService,
    private readonly onlineStatusService: OnlineStatusService,
    private readonly router: Router
  ) {}

  canActivate(next: ActivatedRouteSnapshot, state: RouterStateSnapshot): Observable<boolean | UrlTree> {
    const shareKey: string | undefined = next.queryParams['shareKey'];
    if (next.queryParams['sharing'] === 'true' && shareKey != null && shareKey !== '') {
      // Old sharing links. The join page logs the user in if needed.
      return of(this.router.createUrlTree(['/join', shareKey]));
    }
    const projectId: string = next.params['projectId'];
    return this.authGuard
      .canActivate(next, state)
      .pipe(switchMap(isLoggedIn => (isLoggedIn ? from(this.checkUserOnProject(projectId)) : of(false))));
  }

  private async checkUserOnProject(projectId: string): Promise<boolean | UrlTree> {
    return (await this.canOpenProject(projectId)) || this.router.createUrlTree(['/projects']);
  }

  private async canOpenProject(projectId: string): Promise<boolean> {
    if (!(await this.membershipChecker.isUserOnProject(projectId))) {
      return false;
    }
    // Offline, the server cannot deny the read, and reading a project that is not in IndexedDB would never finish
    if (!this.onlineStatusService.isOnline) {
      return true;
    }
    // Read here rather than only in ProjectComponent, because activating the route makes ActivatedProjectService read the
    // project too, and a denied read there is shown to the user as an error
    return (await getProfileUnlessDenied(this.projectService, projectId)) != null;
  }
}

export interface ConfirmOnLeave {
  confirmLeave(): Promise<boolean>;
}

@Injectable({
  providedIn: 'root'
})
export class DraftNavigationAuthGuard extends RouterGuard implements CanDeactivate<ConfirmOnLeave> {
  constructor(
    authGuard: AuthGuard,
    projectService: SFProjectService,
    permissionsService: PermissionsService,
    router: Router
  ) {
    super(authGuard, projectService, permissionsService, router);
  }

  async canDeactivate(component: ConfirmOnLeave): Promise<boolean> {
    return await component.confirmLeave();
  }

  check(_: SFProjectProfileDoc): boolean {
    return true;
  }
}
