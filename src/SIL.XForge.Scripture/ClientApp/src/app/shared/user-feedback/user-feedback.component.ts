import { Component, EventEmitter, Input, Output } from '@angular/core';
import { MatIconButton } from '@angular/material/button';
import { MatDialogRef } from '@angular/material/dialog';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslocoModule } from '@ngneat/transloco';
import { SFProjectUserConfig } from 'realtime-server/lib/esm/scriptureforge/models/sf-project-user-config';
import { firstValueFrom } from 'rxjs';
import { ActivatedProjectUserConfigService } from 'xforge-common/activated-project-user-config.service';
import { DialogService } from 'xforge-common/dialog.service';
import { issuesEmailTemplate } from 'xforge-common/utils';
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

/** The transloco key, under `user_feedback`, of the question the notice asks on each page. */
const FEEDBACK_PROMPT_KEYS: Record<FeedbackNoticePage, string> = {
  [FeedbackSourcePage.GenerateDraftPage]: 'how_has_drafting_helped_your_project',
  [FeedbackSourcePage.CommunityCheckingPage]: 'has_community_checking_helped_your_project'
};

/** A project user config field holding an ISO date string. */
type FeedbackDateField = keyof Pick<
  SFProjectUserConfig,
  'checkingFeedbackDismissalDate' | 'checkingFeedbackSubmissionDate'
>;

/**
 * The project user config fields that record when the user dismissed the notice on a page, and when they sent
 * feedback from it. The page decides from these whether to show the notice.
 */
const FEEDBACK_NOTICE_DATES: Partial<
  Record<FeedbackNoticePage, { dismissal: FeedbackDateField; submission: FeedbackDateField }>
> = {
  [FeedbackSourcePage.CommunityCheckingPage]: {
    dismissal: 'checkingFeedbackDismissalDate',
    submission: 'checkingFeedbackSubmissionDate'
  }
};

@Component({
  selector: 'app-user-feedback',
  imports: [NoticeComponent, TranslocoModule, MatIconButton, MatIcon, MatTooltip],
  templateUrl: './user-feedback.component.html',
  styleUrls: ['./user-feedback.component.scss']
})
export class UserFeedbackComponent {
  /** The page the notice is shown on, which determines the message and is recorded with the feedback. */
  @Input({ required: true }) source!: FeedbackNoticePage;
  @Output() submitted = new EventEmitter<void>();

  constructor(
    private readonly dialogService: DialogService,
    private readonly activatedProjectUserConfigService: ActivatedProjectUserConfigService,
    private readonly projectService: SFProjectService,
    private readonly brandingService: BrandingService
  ) {}

  get siteName(): string {
    return this.brandingService.siteName;
  }

  get promptKey(): string {
    return FEEDBACK_PROMPT_KEYS[this.source];
  }

  get canDismiss(): boolean {
    return FEEDBACK_NOTICE_DATES[this.source] != null;
  }

  get issueMailTo(): string {
    return issuesEmailTemplate();
  }

  async onDismiss(): Promise<void> {
    await this.recordDate(FEEDBACK_NOTICE_DATES[this.source]?.dismissal);
  }

  async onSendFeedback(): Promise<void> {
    const dialogRef: MatDialogRef<UserFeedbackDialogComponent, UserFeedbackDialogResult | undefined> =
      this.dialogService.openMatDialog<UserFeedbackDialogComponent, UserFeedbackDialogData>(
        UserFeedbackDialogComponent,
        { disableClose: true, data: { source: this.source } }
      );
    const feedback: UserFeedbackDialogResult | undefined = await firstValueFrom(dialogRef.afterClosed());
    if (feedback != null) {
      try {
        await this.projectService.onlineAddUserFeedback(feedback);
        this.submitted.emit();
        void this.dialogService.message('user_feedback.thank_you_for_your_feedback', 'user_feedback.close');
      } catch {
        void this.dialogService.message('user_feedback.error_occurred', 'user_feedback.close');
        return;
      }
      // Recorded on the project the notice is shown for, which the user may not have picked in the dialog
      await this.recordDate(FEEDBACK_NOTICE_DATES[this.source]?.submission);
    }
  }

  private async recordDate(field: FeedbackDateField | undefined): Promise<void> {
    if (field == null) return;
    const projectUserConfigDoc: SFProjectUserConfigDoc | undefined = await firstValueFrom(
      this.activatedProjectUserConfigService.projectUserConfigDoc$
    );
    await projectUserConfigDoc?.submitJson0Op(op => op.set(puc => puc[field]!, new Date().toISOString()));
  }
}
