import { inject, Injectable } from '@angular/core';
import { ActivatedRouteSnapshot, CanDeactivate, Router, RouterStateSnapshot, UrlTree } from '@angular/router';
import { Operation } from 'realtime-server/lib/esm/common/models/project-rights';
import { SF_PROJECT_RIGHTS, SFProjectDomain } from 'realtime-server/lib/esm/scriptureforge/models/sf-project-rights';
import { from, Observable, of } from 'rxjs';
import { map, switchMap } from 'rxjs/operators';
import { AuthGuard } from 'xforge-common/auth.guard';
import { OnlineStatusService } from 'xforge-common/online-status.service';
import { UserService } from 'xforge-common/user.service';
import { SFProjectProfileDoc } from '../core/models/sf-project-profile-doc';
import { PermissionsService } from '../core/permissions.service';
import { SFProjectService } from '../core/sf-project.service';

/**
 * Checks whether the current user is on a project, according to their user doc.
 *
 * The local user doc can be out of date, so it may not list a project that the user was added to while the app was
 * closed, or has only just joined or connected. If it does not list the project and the app is online, the user doc is
 * fetched before deciding.
 *
 * A project that the local user doc does list is not checked with the server, so that opening a project does not wait
 * for a request. The user may have been removed from it since, so callers must handle being denied reading the project
 * (see SFProjectService.getProfileIfReadable).
 */
@Injectable({
  providedIn: 'root'
})
export class ProjectMembershipChecker {
  /**
   * How long to wait for the user doc to be fetched before deciding from the local one. Without a limit, navigation
   * would hang on a blank page when the connection is stalled but still counts as online. The limit is long because a
   * fetch while the app starts has to wait for the websocket to connect, which on a slow connection can take several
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
  protected readonly permissionsService = inject(PermissionsService);
  private readonly membershipChecker = inject(ProjectMembershipChecker);
  private readonly router = inject(Router);

  constructor(
    protected readonly authGuard: AuthGuard,
    protected readonly projectService: SFProjectService
  ) {}

  /**
   * Redirects a logged-in user who may not open the page, because only refusing the navigation would leave a blank page
   * when they pasted the URL, or went Back to a page that is no longer accessible. Users who cannot read the project go
   * to My projects. Users who can read it, but may not open this page, go to the project page, which forwards them to a
   * page they can use, if there is one.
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
   * Gets the project profile, or undefined if the user may not read it. Reading it is only attempted for site
   * administrators and users on the project, because the realtime server would deny anyone else.
   */
  private async getReadableProfile(projectId: string): Promise<SFProjectProfileDoc | undefined> {
    const canRead: boolean =
      this.permissionsService.isServalAdmin ||
      this.permissionsService.isSystemAdmin ||
      (await this.membershipChecker.isUserOnProject(projectId));
    return canRead ? await this.projectService.getProfileIfReadable(projectId) : undefined;
  }
}

@Injectable({
  providedIn: 'root'
})
export class SettingsAuthGuard extends RouterGuard {
  constructor(authGuard: AuthGuard, projectService: SFProjectService) {
    super(authGuard, projectService);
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
  constructor(authGuard: AuthGuard, projectService: SFProjectService) {
    super(authGuard, projectService);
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
    private userService: UserService
  ) {
    super(authGuard, projectService);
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
  constructor(authGuard: AuthGuard, projectService: SFProjectService) {
    super(authGuard, projectService);
  }

  check(projectDoc: SFProjectProfileDoc): boolean {
    return this.permissionsService.canAccessCommunityChecking(projectDoc);
  }
}

@Injectable({
  providedIn: 'root'
})
export class TranslateAuthGuard extends RouterGuard {
  constructor(authGuard: AuthGuard, projectService: SFProjectService) {
    super(authGuard, projectService);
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
    // project too, and a denied read there is shown to the user as an error. A cached profile is not denied (see
    // getProfileIfReadable).
    return (await this.projectService.getProfileIfReadable(projectId)) != null;
  }
}

export interface ConfirmOnLeave {
  confirmLeave(): Promise<boolean>;
}

@Injectable({
  providedIn: 'root'
})
export class DraftNavigationAuthGuard extends RouterGuard implements CanDeactivate<ConfirmOnLeave> {
  constructor(authGuard: AuthGuard, projectService: SFProjectService) {
    super(authGuard, projectService);
  }

  async canDeactivate(component: ConfirmOnLeave): Promise<boolean> {
    return await component.confirmLeave();
  }

  check(_: SFProjectProfileDoc): boolean {
    return true;
  }
}
