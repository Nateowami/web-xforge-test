import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, ErrorHandler } from '@angular/core';
import { FormControl, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButton } from '@angular/material/button';
import { MatFormField, MatLabel } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import { MatProgressSpinner } from '@angular/material/progress-spinner';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoModule } from '@ngneat/transloco';
import { firstValueFrom, from, race } from 'rxjs';
import { filter, map, skipWhile } from 'rxjs/operators';
import { AnonymousService } from 'xforge-common/anonymous.service';
import { AuthService } from 'xforge-common/auth.service';
import { CommandError, isNetworkError } from 'xforge-common/command.service';
import { DataLoadingComponent } from 'xforge-common/data-loading-component';
import { DialogService } from 'xforge-common/dialog.service';
import { ErrorReportingService } from 'xforge-common/error-reporting.service';
import { GenericDialogRef } from 'xforge-common/generic-dialog/generic-dialog.component';
import { en, I18nService } from 'xforge-common/i18n.service';
import { LocationService } from 'xforge-common/location.service';
import { NoticeService } from 'xforge-common/notice.service';
import { OnlineStatusService } from 'xforge-common/online-status.service';
import { quietTakeUntilDestroyed } from 'xforge-common/util/rxjs-util';
import { XFValidators } from 'xforge-common/xfvalidators';
import { ObjectPaths } from '../../type-utils';
import { SFProjectService } from '../core/sf-project.service';
import { NoticeComponent } from '../shared/notice/notice.component';
export interface AnonymousShareKeyDetails {
  projectName: string;
  role: string;
}
export interface AnonymousShareKeyResponse extends AnonymousShareKeyDetails {
  shareKey: string;
}

export const KNOWN_ERROR_CODES: ObjectPaths<typeof en.join>[] = [
  'error_occurred_login',
  'key_already_used',
  'key_expired',
  'max_users_reached',
  'project_link_is_invalid',
  'role_not_found',
  'user_missing'
];

@Component({
  selector: 'app-join',
  templateUrl: './join.component.html',
  styleUrls: ['./join.component.scss'],
  imports: [
    TranslocoModule,
    NoticeComponent,
    FormsModule,
    MatFormField,
    MatLabel,
    MatInput,
    ReactiveFormsModule,
    MatButton,
    MatProgressSpinner
  ]
})
export class JoinComponent extends DataLoadingComponent {
  name: FormControl<string | null> = new FormControl<string | null>('');
  status: 'input' | 'joining' | 'unavailable' = 'unavailable';
  private joiningResponse?: AnonymousShareKeyResponse;

  constructor(
    private readonly anonymousService: AnonymousService,
    private readonly authService: AuthService,
    private readonly dialogService: DialogService,
    readonly i18nService: I18nService,
    private readonly locationService: LocationService,
    private readonly projectService: SFProjectService,
    private readonly onlineStatusService: OnlineStatusService,
    private readonly reportingService: ErrorReportingService,
    private readonly route: ActivatedRoute,
    private readonly router: Router,
    private readonly errorHandler: ErrorHandler,
    noticeService: NoticeService,
    private destroyRef: DestroyRef
  ) {
    super(noticeService, 'JoinComponent');
    const joining$ = this.route.params.pipe(
      map(params => ({
        shareKey: params['shareKey'] as string,
        locale: (params['locale'] as string | undefined) ?? I18nService.defaultLocale.canonicalTag
      })),
      filter(key => typeof key.shareKey === 'string')
    );
    joining$
      .pipe(quietTakeUntilDestroyed(this.destroyRef))
      .subscribe(joining => void this.initialize(joining.shareKey, joining.locale));
    this.onlineStatusService.onlineStatus$
      .pipe(quietTakeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.updateOfflineJoiningStatus());
  }

  get isFormEnabled(): boolean {
    return this.status === 'input';
  }

  get inviteText(): string {
    return this.i18nService.translateAndInsertTags('join.invited_to_join', {
      projectName: this.joiningResponse?.projectName
    });
  }

  get isJoining(): boolean {
    return this.status === 'joining';
  }

  get isOnline(): boolean {
    return this.onlineStatusService.isOnline;
  }

  async joinProject(): Promise<void> {
    if (!this.name.valid || this.name.value == null || this.joiningResponse == null) {
      return;
    }
    this.status = 'joining';
    try {
      this.name.disable();
      await this.anonymousService.generateAccount(
        this.joiningResponse.shareKey,
        this.name.value,
        this.i18nService.localeCode
      );
      await this.authService.tryTransparentAuthentication();
      if (await this.authService.isLoggedIn) {
        await this.joinWithShareKey(this.joiningResponse.shareKey);
      } else {
        this.reportingService.silentError('Unable to login after generating transparent user account');
        await this.dialogService.message('join.error_occurred_login', 'error_messages.try_again');
        this.name.enable();
      }
    } catch (e) {
      await this.handleJoiningError(e);
      this.locationService.go(this.locationService.origin);
    }
    this.status = 'input';
  }

  logIn(): void {
    if (this.status !== 'input') {
      return;
    }
    void this.authService.logIn({ returnUrl: this.locationService.pathname, signUp: false });
  }

  private async joinWithShareKey(shareKey: string): Promise<void> {
    // if the link has sharing turned on, check if the current user needs to be added to the project
    try {
      // It doesn't matter if they are logged in, but we do need to wait for authentication to complete
      // If that fails the user will be redirected to auth0 to sign up
      await this.authService.isLoggedIn;
      const projectId = await this.projectService.onlineJoinWithShareKey(shareKey);
      void this.router.navigateByUrl(`/projects/${projectId}`, { replaceUrl: true });
    } catch (err) {
      await this.handleJoiningError(err);
      void this.router.navigateByUrl('/projects', { replaceUrl: true });
    }
  }

  private async initialize(shareKey: string, locale: string): Promise<void> {
    this.loadingStarted();
    const isLoggedIn: boolean = await this.authService.isLoggedIn;
    if (isLoggedIn) {
      // Joining navigates away whatever the outcome, so the page stays in its loading state
      await this.joinLoggedIn(shareKey);
      return;
    }
    this.i18nService.setLocale(locale);
    if (!this.onlineStatusService.isOnline) {
      // Show the form, disabled with a notice to connect (see updateOfflineJoiningStatus), until the connection returns
      this.loadingFinished();
      const isOnline: boolean = await firstValueFrom(
        this.onlineStatusService.onlineStatus$.pipe(
          filter(online => online),
          quietTakeUntilDestroyed(this.destroyRef)
        ),
        { defaultValue: false }
      );
      if (!isOnline) {
        // The user left the page while offline
        return;
      }
      this.loadingStarted();
    }
    this.name.setValidators([Validators.required, XFValidators.someNonWhitespace]);
    try {
      this.joiningResponse = await this.anonymousService.checkShareKey(shareKey);
    } catch (e) {
      await this.handleJoiningError(e);
      this.locationService.go(this.locationService.origin);
    } finally {
      this.loadingFinished();
    }
  }

  /**
   * Joins without consulting the online flag, because the realtime connection can fail once while the app starts up
   * even though the server answers. Only a join request that could not reach the server asks the user to connect.
   */
  private async joinLoggedIn(shareKey: string): Promise<void> {
    try {
      const projectId = await this.projectService.onlineJoinWithShareKey(shareKey);
      void this.router.navigateByUrl(`/projects/${projectId}`, { replaceUrl: true });
      return;
    } catch (err) {
      if (!isNetworkError(err)) {
        await this.handleJoiningError(err);
        void this.router.navigateByUrl('/projects', { replaceUrl: true });
        return;
      }
    }
    const dialog: GenericDialogRef<void> = this.dialogService.openMessage('join.please_connect_to_use_link');
    const reconnected: boolean = await firstValueFrom(
      race(
        // Wait for the connection to come back, not for an online flag that has not yet noticed it was lost
        this.onlineStatusService.onlineStatus$.pipe(
          skipWhile(online => online),
          filter(online => online),
          map(() => true)
        ),
        from(dialog.result).pipe(map(() => false))
      )
    );
    if (!reconnected) {
      void this.router.navigateByUrl('/projects', { replaceUrl: true });
      return;
    }
    dialog.dialogRef.close();
    await this.joinWithShareKey(shareKey);
  }

  /** Enables the anonymous user's form only while online. */
  private updateOfflineJoiningStatus(): void {
    if (this.onlineStatusService.isOnline && this.status === 'unavailable') {
      this.name.enable();
      this.status = 'input';
    } else {
      this.name.disable();
      this.status = 'unavailable';
    }
  }

  private async showJoinError(key: ObjectPaths<typeof en.join>): Promise<void> {
    await this.dialogService.message(`join.${key}`);
  }

  private async handleJoiningError(error: any): Promise<void> {
    let knownErrorCode: ObjectPaths<typeof en.join> | undefined;
    if (error instanceof HttpErrorResponse) {
      knownErrorCode = this.getKnownErrorCode(error.error);
    } else if (error instanceof CommandError) {
      knownErrorCode = this.getKnownErrorCode(error.message);
    }
    if (knownErrorCode != null) {
      await this.showJoinError(knownErrorCode);
    } else if (isNetworkError(error)) {
      // Judged by the error, not the online flag, since a real server error can arrive during a brief drop
      await this.dialogService.message('join.please_connect_to_use_link');
    } else {
      this.errorHandler.handleError(error);
    }
  }

  private getKnownErrorCode(code: any): ObjectPaths<typeof en.join> | undefined {
    if (KNOWN_ERROR_CODES.includes(code)) return code;
    if (typeof code === 'string') {
      for (const knownCode of KNOWN_ERROR_CODES) {
        if (code.includes(knownCode)) return knownCode;
      }
    }
    return undefined;
  }
}
