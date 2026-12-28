import { Injectable } from '@angular/core';
import { HubConnectionBuilder } from '@microsoft/signalr';
import { Observable } from 'rxjs';
import { AuthService } from 'xforge-common/auth.service';
import { ErrorReportingService } from 'xforge-common/error-reporting.service';
import { OnlineStatusService } from 'xforge-common/online-status.service';
import { NotificationServiceBase } from '../../core/notification-service-base';
import { DraftApplyState } from './draft-import-wizard/draft-import-wizard.component';

/**
 * Provides notification for draft-level events via SignalR.
 */
@Injectable({
  providedIn: 'root'
})
export class DraftNotificationService extends NotificationServiceBase {
  constructor(
    authService: AuthService,
    onlineService: OnlineStatusService,
    errorReportingService: ErrorReportingService
  ) {
    super(authService, onlineService, errorReportingService);
    this.connection = new HubConnectionBuilder()
      .withUrl('/draft-notifications', this.options)
      .withAutomaticReconnect()
      .withStatefulReconnect()
      .build();
  }

  /** Emits the progress of every job that is applying a draft of the project. The jobs cannot be told apart. */
  draftApplyProgress$(projectId: string): Observable<DraftApplyState> {
    return this.projectNotifications$('notifyDraftApplyProgress', projectId);
  }
}
