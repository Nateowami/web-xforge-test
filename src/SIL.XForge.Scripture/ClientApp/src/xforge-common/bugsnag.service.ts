import { Injectable } from '@angular/core';
import Bugsnag, { BreadcrumbType, BrowserConfig, Client, Event, NotifiableError } from '@bugsnag/js';
import { NodeConfig } from '@bugsnag/node';

/**
 * What became of an error passed to Bugsnag:
 * - delivered: Bugsnag's server accepted it.
 * - unreachable: the request got no response, usually because the device is offline.
 * - rejected: Bugsnag's server responded with an error status.
 * - cancelled: Bugsnag decided not to send it, e.g. because it is not started or because of its limit of 10 events per
 *   page (reset on navigation), which failed deliveries also count towards. Also used when Bugsnag does not report back
 *   in time.
 */
export type DeliveryOutcome = 'delivered' | 'unreachable' | 'rejected' | 'cancelled';

export interface DeliveryResult {
  outcome: DeliveryOutcome;
  /** The event Bugsnag created for the error, unless Bugsnag is not started. */
  event?: Event;
  /** Why delivery failed. */
  error?: unknown;
}

/** How long to wait for Bugsnag to report on a delivery, as it does not report back if sending throws. */
export const DELIVERY_TIMEOUT_MS = 60_000;

/**
 * Wrapper around Bugsnag. This injectable service can be mocked to make dependencies of it testable.
 */
@Injectable({
  providedIn: 'root'
})
export class BugsnagService {
  /**
   * Bugsnag's browser delivery only passes on the HTTP status in its error message. Status 0 means there was no
   * response. Anything that cannot be identified as unreachable is treated as rejected, so that it is not retried forever.
   */
  private static failureOutcome(error: unknown): 'unreachable' | 'rejected' {
    const status = /Request failed with status (\d+)/.exec(String((error as Error | undefined)?.message))?.[1];
    return status === '0' ? 'unreachable' : 'rejected';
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
   */
  notify(error: NotifiableError, onError: (event: Event) => void): Promise<DeliveryResult> {
    if (!Bugsnag.isStarted()) return Promise.resolve({ outcome: 'cancelled' });
    return new Promise(resolve => {
      let reachedOnError = false;
      const timeout = setTimeout(() => resolve({ outcome: 'cancelled' }), DELIVERY_TIMEOUT_MS);
      Bugsnag.notify(
        error,
        event => {
          // Bugsnag runs this callback after its own ones and only if none of them cancelled the event. It then tries
          // to deliver the event, even if this callback throws.
          reachedOnError = true;
          onError(event);
        },
        (err, event) => {
          clearTimeout(timeout);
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
