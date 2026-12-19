import { Injectable } from '@angular/core';
import Bugsnag, { BreadcrumbType, BrowserConfig, Client, Event, NotifiableError } from '@bugsnag/js';
import { NodeConfig } from '@bugsnag/node';

/**
 * What became of an error passed to Bugsnag. It is cancelled when Bugsnag decides not to send it, e.g. because it is
 * not started or because of its limit of 10 events per page (reset on navigation), which failed deliveries also count
 * towards.
 */
export type DeliveryOutcome = 'delivered' | 'failed' | 'cancelled';

export interface DeliveryResult {
  outcome: DeliveryOutcome;
  /** The event Bugsnag created for the error, unless Bugsnag is not started. */
  event?: Event;
  /** Why delivery failed. */
  error?: unknown;
}

/**
 * Wrapper around Bugsnag. This injectable service can be mocked to make dependencies of it testable.
 */
@Injectable({
  providedIn: 'root'
})
export class BugsnagService {
  start(apiKeyOrOpts: string | BrowserConfig | NodeConfig): Client {
    return Bugsnag.start(apiKeyOrOpts);
  }

  leaveBreadcrumb(message: string, metadata?: { [key: string]: any }, type?: BreadcrumbType): void {
    if (Bugsnag.isStarted()) Bugsnag.leaveBreadcrumb(message, metadata, type);
  }

  /**
   * Reports an error to Bugsnag. `onError` can modify the event before it is sent, and is only called if Bugsnag is
   * going to send it.
   */
  notify(error: NotifiableError, onError: (event: Event) => void): Promise<DeliveryResult> {
    if (!Bugsnag.isStarted()) return Promise.resolve({ outcome: 'cancelled' });
    return new Promise(resolve => {
      let reachedOnError = false;
      Bugsnag.notify(
        error,
        event => {
          // Bugsnag runs this callback after its own ones and only if none of them cancelled the event. It then tries
          // to deliver the event, even if this callback throws.
          reachedOnError = true;
          onError(event);
        },
        (err, event) => {
          // Bugsnag also reports success when it cancels an event, so tell the two apart
          if (err != null) resolve({ outcome: 'failed', event, error: err });
          else resolve({ outcome: reachedOnError ? 'delivered' : 'cancelled', event });
        }
      );
    });
  }

  setUser(id?: string, email?: string, name?: string): void {
    Bugsnag.setUser(id, email, name);
  }
}
