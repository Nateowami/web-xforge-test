import { Injectable } from '@angular/core';
import Bugsnag, { BreadcrumbType, BrowserConfig, Client, Event, NotifiableError } from '@bugsnag/js';
import { NodeConfig } from '@bugsnag/node';

/**
 * What became of an error passed to Bugsnag:
 * - delivered: Bugsnag's server accepted it.
 * - unreachable: Bugsnag's server did not respond, usually because the device is offline.
 * - rejected: Bugsnag's server responded with an error status.
 * - cancelled: Bugsnag decided not to send it, e.g. because it is not started or because of its limit of 10 events per
 *   page (reset on navigation), which failed deliveries also count towards.
 */
export type DeliveryOutcome = 'delivered' | 'unreachable' | 'rejected' | 'cancelled';

/** Tells the caller of BugsnagService.notify what became of its error, so that it can keep reports that failed. */
export interface DeliveryResult {
  outcome: DeliveryOutcome;
  /** The event Bugsnag created for the error. Only missing when Bugsnag is not started. */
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
  /**
   * Bugsnag's browser delivery only passes on the HTTP status in its error message. When there was no response, the
   * status is 0, or 504 if Angular's service worker is active, as it handles requests to every site and answers with
   * that itself when one fails. Anything that cannot be identified as unreachable is treated as rejected, so that it is
   * not retried forever.
   */
  private static failureOutcome(error: unknown): 'unreachable' | 'rejected' {
    const status = /Request failed with status (\d+)/.exec(String((error as Error | undefined)?.message))?.[1];
    return status === '0' || status === '504' ? 'unreachable' : 'rejected';
  }

  start(apiKeyOrOpts: string | BrowserConfig | NodeConfig): Client {
    return Bugsnag.start(apiKeyOrOpts);
  }

  leaveBreadcrumb(message: string, metadata?: { [key: string]: any }, type?: BreadcrumbType): void {
    if (Bugsnag.isStarted()) Bugsnag.leaveBreadcrumb(message, metadata, type);
  }

  /**
   * Reports an error to Bugsnag. `onError` can modify the event before it is sent, and is only called if Bugsnag is
   * going to send it.
   *
   * The promise can take minutes to resolve on a connection that drops packets, and never resolves if sending throws, as
   * Bugsnag then does not report back.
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
          if (err != null) resolve({ outcome: BugsnagService.failureOutcome(err), event, error: err });
          else resolve({ outcome: reachedOnError ? 'delivered' : 'cancelled', event });
        }
      );
    });
  }

  setUser(id?: string, email?: string, name?: string): void {
    Bugsnag.setUser(id, email, name);
  }
}
