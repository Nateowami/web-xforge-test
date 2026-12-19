import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { of } from 'rxjs';
import { anything, deepEqual, mock, resetCalls, verify, when } from 'ts-mockito';
import { ActivatedProjectUserConfigService } from 'xforge-common/activated-project-user-config.service';
import { DialogService } from 'xforge-common/dialog.service';
import { configureTestingModule, getTestTranslocoModule } from 'xforge-common/test-utils';
import { BrandingService } from '../../core/branding.service';
import { SFProjectService } from '../../core/sf-project.service';
import {
  FeedbackSourcePage,
  UserFeedbackDialogComponent,
  UserFeedbackDialogResult
} from './user-feedback-dialog.component';
import { FeedbackNoticePage, UserFeedbackComponent } from './user-feedback.component';

const mockedDialogService = mock(DialogService);
const mockedProjectService = mock(SFProjectService);
const mockedBrandingService = mock(BrandingService);
const mockedActivatedProjectUserConfigService = mock(ActivatedProjectUserConfigService);

describe('UserFeedbackComponent', () => {
  configureTestingModule(() => ({
    imports: [getTestTranslocoModule(), UserFeedbackComponent],
    providers: [
      { provide: DialogService, useMock: mockedDialogService },
      { provide: SFProjectService, useMock: mockedProjectService },
      { provide: BrandingService, useMock: mockedBrandingService },
      { provide: ActivatedProjectUserConfigService, useMock: mockedActivatedProjectUserConfigService }
    ]
  }));

  it('asks how drafting helped on the generate draft page', () => {
    const env = new TestEnvironment(FeedbackSourcePage.GenerateDraftPage);
    expect(env.noticeText).toContain('Has Scripture Forge drafting helped your project?');
  });

  it('asks whether community checking helped on the community checking page', () => {
    const env = new TestEnvironment(FeedbackSourcePage.CommunityCheckingPage);
    expect(env.noticeText).toContain('Has community checking in Scripture Forge helped your project?');
  });

  it('opens the feedback dialog with the page the notice is on', async () => {
    const env = new TestEnvironment(FeedbackSourcePage.CommunityCheckingPage);
    await env.component.onSendFeedback();

    verify(
      mockedDialogService.openMatDialog(
        UserFeedbackDialogComponent,
        deepEqual({
          disableClose: true,
          data: { requireProjectReference: false, source: FeedbackSourcePage.CommunityCheckingPage }
        })
      )
    ).once();
  });
});

class TestEnvironment {
  readonly fixture: ComponentFixture<UserFeedbackComponent>;
  readonly component: UserFeedbackComponent;

  constructor(source: FeedbackNoticePage) {
    resetCalls(mockedDialogService);
    when(mockedBrandingService.siteName).thenReturn('Scripture Forge');
    when(mockedActivatedProjectUserConfigService.projectUserConfigDoc$).thenReturn(of(undefined));
    // Closing the dialog without a result means the user cancelled, so nothing is sent
    const dialogRef = {
      afterClosed: () => of(undefined)
    } as MatDialogRef<UserFeedbackDialogComponent, UserFeedbackDialogResult | undefined>;
    when(mockedDialogService.openMatDialog(anything(), anything())).thenReturn(dialogRef);

    this.fixture = TestBed.createComponent(UserFeedbackComponent);
    this.component = this.fixture.componentInstance;
    this.fixture.componentRef.setInput('source', source);
    this.fixture.detectChanges();
  }

  get noticeText(): string {
    return (this.fixture.nativeElement as HTMLElement).textContent ?? '';
  }
}
