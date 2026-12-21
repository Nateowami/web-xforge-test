import { BidiModule } from '@angular/cdk/bidi';
import { BreakpointObserver, BreakpointState } from '@angular/cdk/layout';
import { CdkScrollable } from '@angular/cdk/scrolling';
import { AsyncPipe, DOCUMENT } from '@angular/common';
import {
  Component,
  DestroyRef,
  HostBinding,
  Inject,
  Injector,
  OnDestroy,
  OnInit,
  ProviderToken,
  runInInjectionContext
} from '@angular/core';
import { MatButton, MatIconAnchor, MatIconButton } from '@angular/material/button';
import { MatDivider } from '@angular/material/divider';
import { MatIcon } from '@angular/material/icon';
import { MatMenu, MatMenuItem, MatMenuTrigger } from '@angular/material/menu';
import { MatProgressBar } from '@angular/material/progress-bar';
import { MatDrawer, MatDrawerContainer } from '@angular/material/sidenav';
import { MatToolbar, MatToolbarRow } from '@angular/material/toolbar';
import { MatTooltip } from '@angular/material/tooltip';
import {
  ActivatedRouteSnapshot,
  CanActivate,
  CanActivateFn,
  GuardResult,
  MaybeAsync,
  NavigationEnd,
  Router,
  RouterLink,
  RouterOutlet,
  RouterStateSnapshot
} from '@angular/router';
import Bugsnag from '@bugsnag/js';
import { TranslocoModule } from '@ngneat/transloco';
import { cloneDeep } from 'lodash-es';
import { CookieService } from 'ngx-cookie-service';
import { SystemRole } from 'realtime-server/lib/esm/common/models/system-role';
import { AuthType, getAuthType, User } from 'realtime-server/lib/esm/common/models/user';
import { isParatextRole, SFProjectRole } from 'realtime-server/lib/esm/scriptureforge/models/sf-project-role';
import { firstValueFrom, isObservable, Observable, Subscription } from 'rxjs';
import { filter, map } from 'rxjs/operators';
import { ActivatedProjectService } from 'xforge-common/activated-project.service';
import { AuthGuard } from 'xforge-common/auth.guard';
import { AuthService } from 'xforge-common/auth.service';
import { AvatarComponent } from 'xforge-common/avatar/avatar.component';
import { DataLoadingComponent } from 'xforge-common/data-loading-component';
import { DiagnosticOverlayService } from 'xforge-common/diagnostic-overlay.service';
import { DialogService } from 'xforge-common/dialog.service';
import { ErrorReportingService } from 'xforge-common/error-reporting.service';
import { ExperimentalFeaturesDialogComponent } from 'xforge-common/experimental-features/experimental-features-dialog.component';
import { ExperimentalFeaturesService } from 'xforge-common/experimental-features/experimental-features.service';
import { ExternalUrlService } from 'xforge-common/external-url.service';
import { FeatureFlagService } from 'xforge-common/feature-flags/feature-flag.service';
import { FeatureFlagsDialogComponent } from 'xforge-common/feature-flags/feature-flags-dialog.component';
import { FileService } from 'xforge-common/file.service';
import { FontService } from 'xforge-common/font.service';
import { I18nService } from 'xforge-common/i18n.service';
import { LocationService } from 'xforge-common/location.service';
import { Breakpoint, MediaBreakpointService } from 'xforge-common/media-breakpoints/media-breakpoint.service';
import { UserDoc } from 'xforge-common/models/user-doc';
import { NoticeService } from 'xforge-common/notice.service';
import { OnlineStatusService } from 'xforge-common/online-status.service';
import { PWA_BEFORE_PROMPT_CAN_BE_SHOWN_AGAIN, PwaService } from 'xforge-common/pwa.service';
import { RouterLinkDirective } from 'xforge-common/router-link.directive';
import {
  BrowserIssue,
  SupportedBrowsersDialogComponent
} from 'xforge-common/supported-browsers-dialog/supported-browsers-dialog.component';
import { Appearance, ThemeService } from 'xforge-common/theme.service';
import { UserService } from 'xforge-common/user.service';
import { quietTakeUntilDestroyed } from 'xforge-common/util/rxjs-util';
import { issuesEmailTemplate, supportedBrowser } from 'xforge-common/utils';
import versionData from '../../../version.json';
import { environment } from '../environments/environment';
import { BrandingService } from './core/branding.service';
import { SFProjectProfileDoc } from './core/models/sf-project-profile-doc';
import { roleCanAccessTranslate } from './core/models/sf-project-role-info';
import { SFProjectService } from './core/sf-project.service';
import { NavigationComponent } from './navigation/navigation.component';
import { GlobalNoticesComponent } from './shared/global-notices/global-notices.component';
import { checkAppAccess } from './shared/utils';

declare function gtag(...args: any): void;

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  styleUrls: ['./app.component.scss'],
  imports: [
    AsyncPipe,
    TranslocoModule,
    RouterLink,
    AvatarComponent,
    RouterLinkDirective,
    NavigationComponent,
    GlobalNoticesComponent,
    RouterOutlet,
    MatIcon,
    MatDrawerContainer,
    MatButton,
    MatIconAnchor,
    MatIconButton,
    MatMenu,
    MatMenuItem,
    MatMenuTrigger,
    MatTooltip,
    MatToolbar,
    MatToolbarRow,
    MatProgressBar,
    MatDivider,
    MatDrawer,
    MatDrawerContainer,
    CdkScrollable,
    BidiModule
  ]
})
export class AppComponent extends DataLoadingComponent implements OnInit, OnDestroy {
  @HostBinding('style.--project-font')
  protected projectFont: string | null = null;

  version: string = versionData.version;
  issueEmail: string = environment.issueEmail;
  versionNumberClickCount = 0;

  hasUpdate: boolean = false;

  protected isAppOnline: boolean = false;
  protected isExpanded: boolean = false;
  protected isScreenTiny = false;

  private currentUserDoc?: UserDoc;
  private isLoggedInUserAnonymous: boolean = false;
  private _selectedProjectDoc?: SFProjectProfileDoc;
  private selectedProjectDeleteSub?: Subscription;
  private selectedProjectChangedSub?: Subscription;
  private _isDrawerPermanent: boolean = true;

  constructor(
    private readonly router: Router,
    private readonly authService: AuthService,
    @Inject(DOCUMENT) private readonly document: Document,
    private readonly userService: UserService,
    private readonly projectService: SFProjectService,
    private readonly dialogService: DialogService,
    private readonly diagnosticOverlayService: DiagnosticOverlayService,
    private readonly fileService: FileService,
    private readonly reportingService: ErrorReportingService,
    private readonly activatedProjectService: ActivatedProjectService,
    private readonly locationService: LocationService,
    private readonly breakpointObserver: BreakpointObserver,
    private readonly breakpointService: MediaBreakpointService,
    private readonly cookieService: CookieService,
    readonly noticeService: NoticeService,
    readonly i18n: I18nService,
    readonly urls: ExternalUrlService,
    readonly featureFlags: FeatureFlagService,
    private readonly pwaService: PwaService,
    private readonly themeService: ThemeService,
    private readonly fontService: FontService,
    private readonly brandingService: BrandingService,
    onlineStatusService: OnlineStatusService,
    readonly experimentalFeatures: ExperimentalFeaturesService,
    private destroyRef: DestroyRef,
    private readonly injector: Injector
  ) {
    super(noticeService, 'AppComponent');
    this.breakpointObserver
      .observe(this.breakpointService.width('>', Breakpoint.LG))
      .pipe(quietTakeUntilDestroyed(this.destroyRef))
      .subscribe((value: BreakpointState) => (this.isDrawerPermanent = value.matches));

    this.breakpointObserver
      .observe(this.breakpointService.width('<', Breakpoint.SM))
      .pipe(quietTakeUntilDestroyed(this.destroyRef))
      .subscribe((state: BreakpointState) => (this.isScreenTiny = state.matches));

    // Check full online status changes
    this.isAppOnline = onlineStatusService.isOnline;
    onlineStatusService.onlineStatus$.pipe(quietTakeUntilDestroyed(this.destroyRef)).subscribe(status => {
      if (status !== this.isAppOnline) {
        this.isAppOnline = status;
        this.checkDeviceStorage();
      }
    });

    // Check browser online status to allow checks with Auth0
    onlineStatusService.onlineBrowserStatus$.pipe(quietTakeUntilDestroyed(this.destroyRef)).subscribe(status => {
      // Check authentication when coming back online
      // This is also run on first load when the websocket connects for the first time
      if (status && !this.isAppLoading) {
        void this.authService.checkOnlineAuth();
      }
    });

    pwaService.hasUpdate$.pipe(quietTakeUntilDestroyed(this.destroyRef)).subscribe(() => (this.hasUpdate = true));

    // Google Analytics - send data at end of navigation so we get data inside the SPA client-side routing
    if (environment.releaseStage === 'live') {
      const navEndEvent$ = router.events.pipe(
        filter(e => e instanceof NavigationEnd),
        map(e => e as NavigationEnd)
      );
      navEndEvent$.pipe(quietTakeUntilDestroyed(this.destroyRef)).subscribe(e => {
        if (this.isAppOnline) {
          gtag('config', 'UA-22170471-15', { page_path: e.urlAfterRedirects });
        }
      });
    }
  }

  setAppearance(appearanceSetting: Appearance): void {
    this.themeService.set(appearanceSetting);
  }

  get appearanceSetting(): Appearance {
    return this.themeService.appearanceSetting;
  }

  get canInstallOnDevice$(): Observable<boolean> {
    return this.pwaService.canInstall$;
  }

  get showInstallIconOnAvatar$(): Observable<boolean> {
    return this.canInstallOnDevice$.pipe(
      filter(() => this.pwaService.installPromptLastShownTime + PWA_BEFORE_PROMPT_CAN_BE_SHOWN_AGAIN < Date.now())
    );
  }

  get showCheckingDisabled(): boolean {
    return (
      this._selectedProjectDoc != null &&
      this._selectedProjectDoc.data != null &&
      !this._selectedProjectDoc.data.checkingConfig.checkingEnabled &&
      this.selectedProjectRole != null &&
      !roleCanAccessTranslate(this.selectedProjectRole)
    );
  }

  get issueMailTo(): string {
    return issuesEmailTemplate();
  }

  /** If is production server. */
  get isLive(): boolean {
    return environment.releaseStage === 'live';
  }

  get isDrawerPermanent(): boolean {
    return this._isDrawerPermanent;
  }

  set isDrawerPermanent(value: boolean) {
    if (this._isDrawerPermanent !== value) {
      this._isDrawerPermanent = value;
      if (!this._isDrawerPermanent) {
        this.collapseDrawer();
      }
    }
  }

  get lastSelectedProjectId(): string | undefined {
    return this.currentUser?.sites[environment.siteId].currentProjectId;
  }

  get appIconLink(): string[] {
    return this.router.url === '/projects' && this.lastSelectedProjectId != null
      ? ['/projects', this.lastSelectedProjectId]
      : ['/projects'];
  }

  get isLoggedIn(): Observable<boolean> {
    return this.authService.loggedInState$.pipe(map(state => state.loggedIn));
  }

  get isAppLoading(): boolean {
    return this.noticeService.isAppLoading;
  }

  get isServalAdmin(): boolean {
    return this.authService.currentUserRoles.includes(SystemRole.ServalAdmin);
  }

  get isSystemAdmin(): boolean {
    return this.authService.currentUserRoles.includes(SystemRole.SystemAdmin);
  }

  get currentUser(): User | undefined {
    return this.currentUserDoc == null ? undefined : this.currentUserDoc.data;
  }

  get canChangePassword(): boolean {
    if (this.currentUser == null || this.isLoggedInUserAnonymous) {
      return false;
    }
    return getAuthType(this.currentUser.authId) === AuthType.Account;
  }

  get selectedProjectDoc(): SFProjectProfileDoc | undefined {
    return this.activatedProjectService.projectDoc;
  }

  get selectedProjectId(): string | undefined {
    return this._selectedProjectDoc == null ? undefined : this._selectedProjectDoc.id;
  }

  get isProjectSelected(): boolean {
    return this.activatedProjectService.projectId != null;
  }

  get selectedProjectRole(): SFProjectRole | undefined {
    return this.currentUserDoc == null
      ? undefined
      : (this._selectedProjectDoc?.data?.userRoles[this.currentUserDoc.id] as SFProjectRole);
  }

  get userIsMemberOfPTProject(): boolean | undefined {
    const role = this.selectedProjectRole;
    return role == null ? undefined : isParatextRole(role);
  }

  async ngOnInit(): Promise<void> {
    // Set title before awaiting login so that logged out pages (e.g. join page) doesn't have "Loading..." title
    this.document.title = this.brandingService.siteName;
    await this.authService.loggedIn;
    this.loadingStarted();
    this.currentUserDoc = await this.userService.getCurrentUser();
    const userData: User | undefined = cloneDeep(this.currentUserDoc.data);
    if (userData != null) {
      const userDataWithId = { ...userData, id: this.currentUserDoc.id };
      this.reportingService.addMeta(userDataWithId, 'user');
      if (Bugsnag.isStarted()) Bugsnag.setUser(this.currentUserDoc.id);
    }

    const isNewlyLoggedIn = await this.authService.isNewlyLoggedIn;
    this.isLoggedInUserAnonymous = await this.authService.isLoggedInUserAnonymous;
    const isBrowserSupported = supportedBrowser();
    this.reportingService.addMeta({ isBrowserSupported });
    if (isNewlyLoggedIn && !isBrowserSupported) {
      this.dialogService.openMatDialog(SupportedBrowsersDialogComponent, {
        data: BrowserIssue.Upgrade
      });
    }

    // If the user is logged in, but they do not have user profile, pull it from Auth0
    const isLoggedIn = await this.authService.isLoggedIn;
    if (isLoggedIn && this.currentUserDoc.data == null) {
      await this.authService.pullAuthUserProfile();
      await this.currentUserDoc.onlineFetch();
    }

    // Set the locale to the Auth0 user profile on first login
    const languageTag: string | undefined = this.currentUserDoc.data?.interfaceLanguage;
    if (
      isNewlyLoggedIn &&
      languageTag != null &&
      I18nService.getLocale(languageTag)?.canonicalTag !== this.i18n.localeCode
    ) {
      this.i18n.setLocale(languageTag);
    }

    // Monitor current project
    this.activatedProjectService.projectDoc$
      .pipe(quietTakeUntilDestroyed(this.destroyRef))
      .subscribe(async (selectedProjectDoc?: SFProjectProfileDoc) => {
        this._selectedProjectDoc = selectedProjectDoc;
        if (this._selectedProjectDoc == null || !this._selectedProjectDoc.isLoaded) {
          this.projectFont = null;
          return;
        }
        this.projectFont = this.fontService.getFontFamilyFromProject(this._selectedProjectDoc.data);
        void this.userService.setCurrentProjectId(this.currentUserDoc!, this._selectedProjectDoc.id);

        if (this.selectedProjectDeleteSub != null) {
          this.selectedProjectDeleteSub.unsubscribe();
        }
        this.selectedProjectDeleteSub = this._selectedProjectDoc?.delete$.subscribe(() => {
          // handle remotely deleted project
          const userDoc = this.currentUserDoc;
          if (userDoc != null && this.userService.currentProjectId(userDoc) != null) {
            void this.showProjectDeletedDialog();
          }
        });

        // Serval and system admins can view projects they are not a member of, so only a change from being on the
        // project to not being on it means the user was removed.
        let wasOnProject: boolean =
          this.currentUserDoc != null && this.currentUserDoc.id in (this._selectedProjectDoc.data?.userRoles ?? {});
        this.selectedProjectChangedSub?.unsubscribe();
        this.selectedProjectChangedSub = this._selectedProjectDoc?.remoteChanges$.subscribe(() => {
          if (this._selectedProjectDoc?.data != null && this.currentUserDoc != null) {
            // Ensure the project font is up to date
            this.projectFont = this.fontService.getFontFamilyFromProject(this._selectedProjectDoc.data);
            const isOnProject: boolean = this.currentUserDoc.id in this._selectedProjectDoc.data.userRoles;
            if (wasOnProject && !isOnProject) {
              void this.onRemovedFromProject(this._selectedProjectDoc.id);
              wasOnProject = false;
              // Skip checkAppAccess: if the guards deny, showProjectDeletedDialog redirects, and if they allow, the
              // user is meant to stay where they are
              return;
            }
            wasOnProject = isOnProject;

            checkAppAccess(
              this._selectedProjectDoc,
              this.currentUserDoc.id,
              this.locationService.pathname,
              this.router
            );
          }
        });

        this.checkDeviceStorage();
      });

    this.router.events.subscribe(event => {
      if (event instanceof NavigationEnd) {
        // Any time we navigate somewhere, the drawer shouldn't still be expanded (which will only be noticeable on
        // smaller screens where the drawer is not permanent).
        this.isExpanded = false;
      }
    });

    this.loadingFinished();
  }

  ngOnDestroy(): void {
    this.selectedProjectDeleteSub?.unsubscribe();
    this.selectedProjectChangedSub?.unsubscribe();
  }

  setLocale(locale: string): void {
    this.i18n.setLocale(locale);
    void this.authService.updateInterfaceLanguage(locale);
  }

  changePassword(): void {
    if (this.currentUser == null) {
      return;
    } else if (!this.isAppOnline) {
      this.noticeService.show(this.i18n.translateStatic('app.action_not_available_offline'));
    } else {
      void this.authService
        .changePassword(this.currentUser.email)
        .then(() => {
          this.noticeService.show(this.i18n.translateStatic('app.password_reset_email_sent'));
        })
        .catch(() => {
          void this.dialogService.message('app.cannot_change_password');
        });
    }
  }

  editName(): void {
    if (this.isAppOnline) {
      void this.userService.editDisplayName(false);
    } else {
      this.noticeService.show(this.i18n.translateStatic('app.action_not_available_offline'));
    }
  }

  dismissInstallIcon(): void {
    this.pwaService.setInstallPromptLastShownTime();
  }

  async hangfireDashboard(): Promise<void> {
    // The access token will be undefined if offline
    const accessToken: string | undefined = await this.authService.getAccessToken();
    if (accessToken != null) {
      // Grant 30 minutes access to the dashboard
      const expires = new Date();
      expires.setMinutes(expires.getMinutes() + 30);
      this.cookieService.set('Hangfire', accessToken, expires, '/hangfire');
      this.locationService.openInNewTab('/hangfire');
    }
  }

  installOnDevice(): void {
    void this.pwaService.install();
  }

  logOut(): void {
    void this.authService.logOut();
  }

  collapseDrawer(): void {
    this.isExpanded = false;
  }

  openDrawer(): void {
    this.isExpanded = true;
  }

  toggleDrawer(): void {
    this.isExpanded = !this.isExpanded;
  }

  drawerCollapsed(): void {
    this.isExpanded = false;
  }

  reloadWithUpdates(): void {
    this.pwaService.activateUpdates();
  }

  openFeatureFlagDialog(): void {
    this.dialogService.openMatDialog(FeatureFlagsDialogComponent);
  }

  openExperimentalFeaturesDialog(): void {
    this.dialogService.openMatDialog(ExperimentalFeaturesDialogComponent);
  }

  openDiagnosticOverlay(): void {
    this.diagnosticOverlayService.open();
  }

  versionNumberClicked(): void {
    this.versionNumberClickCount++;
    if (this.versionNumberClickCount >= 7) {
      this.featureFlags.showDeveloperTools.enabled = true;
    }
  }

  private async onRemovedFromProject(projectId: string): Promise<void> {
    // Take this project's subscriptions now, as the selected project can change while the guards run
    const projectSubs: (Subscription | undefined)[] = [this.selectedProjectChangedSub, this.selectedProjectDeleteSub];
    const isOnProjectPage = (): boolean => this.currentLeafRoute().params['projectId'] === projectId;
    // A site role can still let the user see this page, such as a Serval admin on the project's settings. The guards
    // only answer for this project's page, so if the user has already moved on they are not asked.
    if (isOnProjectPage() && (await this.currentRouteGuardsAllow())) return;
    // Stop listening to the project so that its later changes, or deleting it locally, do not show the notice again
    for (const sub of projectSubs) sub?.unsubscribe();
    // A user who has already left the project does not need telling, and would be sent away from where they are now
    if (isOnProjectPage()) void this.showProjectDeletedDialog();
    void this.projectService.localDelete(projectId);
  }

  private currentLeafRoute(): ActivatedRouteSnapshot {
    let route: ActivatedRouteSnapshot = this.router.routerState.snapshot.root;
    while (route.firstChild != null) route = route.firstChild;
    return route;
  }

  /** Runs the current route's canActivate guards again, so the routes stay the one place that says who can see what. */
  private async currentRouteGuardsAllow(): Promise<boolean> {
    const state: RouterStateSnapshot = this.router.routerState.snapshot;
    const route: ActivatedRouteSnapshot = this.currentLeafRoute();
    // AuthGuard only checks that the user is logged in, so on its own (the project overview) it says nothing about
    // whether the user can see the project
    const guards = (route.routeConfig?.canActivate ?? []).filter(guard => guard !== AuthGuard);
    if (guards.length === 0) return false;
    try {
      for (const guard of guards) {
        // Same lookup as the router: an injectable guard class, otherwise a CanActivateFn
        const instance: CanActivate | null = this.injector.get(guard as ProviderToken<CanActivate>, null);
        const result: MaybeAsync<GuardResult> =
          instance != null
            ? instance.canActivate(route, state)
            : runInInjectionContext(this.injector, () => (guard as CanActivateFn)(route, state));
        if ((isObservable(result) ? await firstValueFrom(result) : await result) !== true) return false;
      }
      return true;
    } catch (error) {
      this.reportingService.silentError(
        'Could not ask the route guards whether a removed user can stay',
        ErrorReportingService.normalizeError(error)
      );
      return false;
    }
  }

  private async showProjectDeletedDialog(): Promise<void> {
    this.userService.clearLocalCurrentProjectId();
    // Leave the project before telling the user about it. If we wait for the dialog to be dismissed, the project's
    // components stay alive behind it and keep polling the API for a project that no longer exists.
    await this.navigateToStart();
    await this.dialogService.message('app.project_has_been_deleted');
  }

  private navigateToStart(): Promise<boolean> {
    return new Promise(resolve =>
      setTimeout(() => resolve(this.router.navigateByUrl('/projects', { replaceUrl: true })))
    );
  }

  private checkDeviceStorage(): void {
    // Allow 5 seconds for the app to process any caching in progress
    const SPACE_IN_MB = 20;
    setTimeout(() => this.fileService.notifyUserIfStorageQuotaBelow(SPACE_IN_MB), 5000);
  }
}
