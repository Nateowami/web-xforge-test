import { ComponentFixture, fakeAsync, flush, TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { By } from '@angular/platform-browser';
import {
  getSFProjectUserConfigDocId,
  SFProjectUserConfig
} from 'realtime-server/lib/esm/scriptureforge/models/sf-project-user-config';
import { createTestProjectUserConfig } from 'realtime-server/lib/esm/scriptureforge/models/sf-project-user-config-test-data';
import { defer, of } from 'rxjs';
import { anything, deepEqual, mock, resetCalls, verify, when } from 'ts-mockito';
import { ActivatedProjectUserConfigService } from 'xforge-common/activated-project-user-config.service';
import { DialogService } from 'xforge-common/dialog.service';
import { configureTestingModule, getTestTranslocoModule } from 'xforge-common/test-utils';
import { provideTestRealtime } from 'xforge-common/test-realtime-providers';
import { TestRealtimeService } from 'xforge-common/test-realtime.service';
import { BrandingService } from '../../core/branding.service';
import { SFProjectUserConfigDoc } from '../../core/models/sf-project-user-config-doc';
import { SF_TYPE_REGISTRY } from '../../core/models/sf-type-registry';
import { SFProjectService } from '../../core/sf-project.service';
import {
  FeedbackPermission,
  FeedbackSourcePage,
  FeedbackType,
  UserFeedbackDialogComponent,
  UserFeedbackDialogResult
} from './user-feedback-dialog.component';
import { FeedbackNoticePage, UserFeedbackComponent } from './user-feedback.component';

const mockedDialogService = mock(DialogService);
const mockedProjectService = mock(SFProjectService);
const mockedBrandingService = mock(BrandingService);
const mockedActivatedProjectUserConfigService = mock(ActivatedProjectUserConfigService);

const userConfigDocId: string = getSFProjectUserConfigDocId('project01', 'user01');

describe('UserFeedbackComponent', () => {
  configureTestingModule(() => ({
    imports: [getTestTranslocoModule(), UserFeedbackComponent],
    providers: [
      provideTestRealtime(SF_TYPE_REGISTRY),
      { provide: DialogService, useMock: mockedDialogService },
      { provide: SFProjectService, useMock: mockedProjectService },
      { provide: BrandingService, useMock: mockedBrandingService },
      { provide: ActivatedProjectUserConfigService, useMock: mockedActivatedProjectUserConfigService }
    ]
  }));

  it('asks how drafting helped on the generate draft page', fakeAsync(() => {
    const env = new TestEnvironment(FeedbackSourcePage.GenerateDraftPage);
    expect(env.noticeText).toContain('Has Scripture Forge drafting helped your project?');
  }));

  it('asks whether community checking helped on the community checking page', fakeAsync(() => {
    const env = new TestEnvironment(FeedbackSourcePage.CommunityCheckingPage);
    expect(env.noticeText).toContain('Has community checking in Scripture Forge helped your project?');
  }));

  it('opens the feedback dialog with the page the notice is on', fakeAsync(() => {
    const env = new TestEnvironment(FeedbackSourcePage.CommunityCheckingPage);
    env.sendFeedback(undefined);

    verify(
      mockedDialogService.openMatDialog(
        UserFeedbackDialogComponent,
        deepEqual({
          disableClose: true,
          data: { requireProjectReference: false, source: FeedbackSourcePage.CommunityCheckingPage }
        })
      )
    ).once();
  }));

  it('records the dismissal of the community checking notice on the project user config', fakeAsync(() => {
    const env = new TestEnvironment(FeedbackSourcePage.CommunityCheckingPage);
    expect(env.dismissButton).not.toBeNull();

    env.dismissButton!.click();
    flush();

    expect(env.isRecent(env.userConfig.checkingFeedbackDismissalDate)).toBe(true);
    expect(env.userConfig.checkingFeedbackSubmissionDate).toBeUndefined();
  }));

  it('records the dismissal of the draft notice on the project user config', fakeAsync(() => {
    const env = new TestEnvironment(FeedbackSourcePage.GenerateDraftPage);

    env.dismissButton!.click();
    flush();

    expect(env.isRecent(env.userConfig.draftFeedbackDismissalDate)).toBe(true);
    expect(env.userConfig.checkingFeedbackDismissalDate).toBeUndefined();
  }));

  it('leaves recording draft feedback to the backend', fakeAsync(() => {
    const env = new TestEnvironment(FeedbackSourcePage.GenerateDraftPage);
    when(mockedProjectService.onlineAddUserFeedback(anything(), anything())).thenResolve();

    env.sendFeedback(TestEnvironment.feedbackAbout('project01', FeedbackSourcePage.GenerateDraftPage));

    verify(mockedProjectService.onlineAddUserFeedback(anything(), anything())).once();
    expect(env.userConfig.draftFeedbackSubmissionDate).toBeUndefined();
    expect(env.userConfig.checkingFeedbackSubmissionDate).toBeUndefined();
  }));

  it('records feedback sent from the notice against the project the notice is shown for', fakeAsync(() => {
    const env = new TestEnvironment(FeedbackSourcePage.CommunityCheckingPage);
    when(mockedProjectService.onlineAddUserFeedback(anything(), anything())).thenResolve();

    // The user picked a different project in the dialog
    env.sendFeedback(TestEnvironment.feedbackAbout('project02'));

    verify(mockedProjectService.onlineAddUserFeedback(anything(), anything())).once();
    expect(env.isRecent(env.userConfig.checkingFeedbackSubmissionDate)).toBe(true);
    expect(env.userConfig.checkingFeedbackDismissalDate).toBeUndefined();
  }));

  it('does not record feedback that failed to send', fakeAsync(() => {
    const env = new TestEnvironment(FeedbackSourcePage.CommunityCheckingPage);
    when(mockedProjectService.onlineAddUserFeedback(anything(), anything())).thenReject(new Error('error'));

    env.sendFeedback(TestEnvironment.feedbackAbout('project01'));

    verify(mockedDialogService.message('user_feedback.error_occurred', 'user_feedback.close')).once();
    expect(env.userConfig.checkingFeedbackSubmissionDate).toBeUndefined();
  }));

  it('does not record anything when the user cancels the dialog', fakeAsync(() => {
    const env = new TestEnvironment(FeedbackSourcePage.CommunityCheckingPage);

    env.sendFeedback(undefined);

    verify(mockedProjectService.onlineAddUserFeedback(anything(), anything())).never();
    expect(env.userConfig.checkingFeedbackSubmissionDate).toBeUndefined();
  }));
});

class TestEnvironment {
  readonly fixture: ComponentFixture<UserFeedbackComponent>;
  readonly component: UserFeedbackComponent;
  private readonly realtimeService: TestRealtimeService = TestBed.inject(TestRealtimeService);

  constructor(source: FeedbackNoticePage) {
    resetCalls(mockedDialogService);
    resetCalls(mockedProjectService);
    when(mockedBrandingService.siteName).thenReturn('Scripture Forge');
    this.realtimeService.addSnapshot(SFProjectUserConfigDoc.COLLECTION, {
      id: userConfigDocId,
      data: createTestProjectUserConfig({ projectRef: 'project01', ownerRef: 'user01' })
    });
    when(mockedActivatedProjectUserConfigService.projectUserConfigDoc$).thenReturn(
      defer(() =>
        this.realtimeService.subscribe<SFProjectUserConfigDoc>(SFProjectUserConfigDoc.COLLECTION, userConfigDocId)
      )
    );

    this.fixture = TestBed.createComponent(UserFeedbackComponent);
    this.component = this.fixture.componentInstance;
    this.fixture.componentRef.setInput('source', source);
    this.fixture.detectChanges();
    flush();
  }

  static feedbackAbout(
    sfProjectId: string,
    source: FeedbackSourcePage = FeedbackSourcePage.CommunityCheckingPage
  ): UserFeedbackDialogResult {
    return {
      sfProjectId,
      feedbackParams: {
        type: FeedbackType.HowSfImpactedProject,
        source,
        permission: FeedbackPermission.Private,
        feedback: 'It helped'
      }
    };
  }

  get noticeText(): string {
    return (this.fixture.nativeElement as HTMLElement).textContent ?? '';
  }

  get dismissButton(): HTMLButtonElement | null {
    return this.fixture.debugElement.query(By.css('.dismiss-button'))?.nativeElement ?? null;
  }

  get userConfig(): SFProjectUserConfig {
    return this.realtimeService.get<SFProjectUserConfigDoc>(SFProjectUserConfigDoc.COLLECTION, userConfigDocId).data!;
  }

  /** Simulates clicking Send feedback, and the dialog closing with the given result. */
  sendFeedback(result: UserFeedbackDialogResult | undefined): void {
    when(mockedDialogService.openMatDialog(anything(), anything())).thenReturn({
      afterClosed: () => of(result)
    } as MatDialogRef<UserFeedbackDialogComponent, UserFeedbackDialogResult | undefined>);
    void this.component.onSendFeedback();
    flush();
  }

  isRecent(isoDate: string | undefined): boolean {
    return isoDate != null && Date.now() - new Date(isoDate).getTime() < 60_000;
  }
}
