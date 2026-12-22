import { AsyncPipe } from '@angular/common';
import { Component, DestroyRef, Input, OnInit } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconButton } from '@angular/material/button';
import { MatDialogRef } from '@angular/material/dialog';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslocoModule } from '@ngneat/transloco';
import { SFProjectUserConfig } from 'realtime-server/lib/esm/scriptureforge/models/sf-project-user-config';
import { firstValueFrom, Observable } from 'rxjs';
import { ActivatedProjectUserConfigService } from 'xforge-common/activated-project-user-config.service';
import { DialogService } from 'xforge-common/dialog.service';
import { I18nKey, I18nService } from 'xforge-common/i18n.service';
import { environment } from '../../../environments/environment';
import { BrandingService } from '../../core/branding.service';
import { SFProjectUserConfigDoc } from '../../core/models/sf-project-user-config-doc';
import { SFProjectService } from '../../core/sf-project.service';
import { NoticeComponent } from '../notice/notice.component';
import {
  FeedbackSourcePage,
  UserFeedbackDialogComponent,
  UserFeedbackDialogData,
  UserFeedbackDialogResult
} from './user-feedback-dialog.component';

/** The pages that show the feedback notice. */
export type FeedbackNoticePage = Exclude<FeedbackSourcePage, FeedbackSourcePage.None>;

/** The key of the message the notice shows on each page, with links to send feedback and ask for help. */
const FEEDBACK_PROMPT_KEYS: Record<FeedbackNoticePage, I18nKey> = {
  [FeedbackSourcePage.GenerateDraftPage]: 'user_feedback.has_drafting_helped_project_send_feedback',
  [FeedbackSourcePage.CommunityCheckingPage]: 'user_feedback.has_community_checking_helped_project_send_feedback'
};

/**
 * The project user config field that records when the user dismissed the notice on each page. The backend records
 * when feedback was sent, on the config for the project picked in the dialog.
 */
const FEEDBACK_DISMISSAL_DATES: Record<
  FeedbackNoticePage,
  keyof Pick<SFProjectUserConfig, 'draftFeedbackDismissalDate' | 'checkingFeedbackDismissalDate'>
> = {
  [FeedbackSourcePage.GenerateDraftPage]: 'draftFeedbackDismissalDate',
  [FeedbackSourcePage.CommunityCheckingPage]: 'checkingFeedbackDismissalDate'
};

/**
 * A notice asking the user for feedback, which opens the feedback dialog and submits what the user enters.
 */
@Component({
  selector: 'app-user-feedback',
  imports: [AsyncPipe, MatIcon, MatIconButton, MatTooltip, NoticeComponent, TranslocoModule],
  templateUrl: './user-feedback.component.html',
  styleUrls: ['./user-feedback.component.scss']
})
export class UserFeedbackComponent implements OnInit {
  @Input() requireReferenceProject = false;
  /** The page the notice is shown on, which determines the message and is recorded with the feedback. */
  @Input({ required: true }) source!: FeedbackNoticePage;

  feedbackPrompt?: Observable<{ text: string; id?: number }[]>;

  private projectUserConfigDoc?: SFProjectUserConfigDoc;

  constructor(
    private readonly dialogService: DialogService,
    private readonly activatedProjectUserConfigService: ActivatedProjectUserConfigService,
    private readonly destroyRef: DestroyRef,
    private readonly projectService: SFProjectService,
    private readonly brandingService: BrandingService,
    private readonly i18n: I18nService
  ) {
    this.activatedProjectUserConfigService.projectUserConfigDoc$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(doc => (this.projectUserConfigDoc = doc));
  }

  get issueEmail(): string {
    return environment.issueEmail;
  }

  ngOnInit(): void {
    // The message depends on the source input, which is not available until ngOnInit
    this.feedbackPrompt = this.i18n.interpolate(FEEDBACK_PROMPT_KEYS[this.source], {
      siteName: this.brandingService.siteName
    });
  }

  async onDismiss(): Promise<void> {
    const field = FEEDBACK_DISMISSAL_DATES[this.source];
    await this.projectUserConfigDoc?.submitJson0Op(op => op.set(puc => puc[field]!, new Date().toISOString()));
  }

  async onSendFeedback(): Promise<void> {
    const dialogRef: MatDialogRef<UserFeedbackDialogComponent, UserFeedbackDialogResult | undefined> =
      this.dialogService.openMatDialog<UserFeedbackDialogComponent, UserFeedbackDialogData>(
        UserFeedbackDialogComponent,
        { disableClose: true, data: { requireProjectReference: this.requireReferenceProject, source: this.source } }
      );
    const feedback: UserFeedbackDialogResult | undefined = await firstValueFrom(dialogRef.afterClosed());
    if (feedback != null) {
      try {
        await this.projectService.onlineAddUserFeedback(feedback.sfProjectId, feedback.feedbackParams);
        void this.dialogService.message('user_feedback.thank_you_for_your_feedback', 'user_feedback.close');
      } catch {
        void this.dialogService.message('user_feedback.error_occurred', 'user_feedback.close');
      }
    }
  }
}
