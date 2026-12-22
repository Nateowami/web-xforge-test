import { Injectable } from '@angular/core';
import { Event, NotifiableError } from '@bugsnag/js';
import { Observable, Subject } from 'rxjs';
import { BugsnagService, DeliveryResult } from './bugsnag.service';

export interface EventMetadata {
  [key: string]: object;
}

/** An error report that Bugsnag tried to send, but that did not get through. */
export interface UndeliveredReport {
  event: Event;
  /** The metadata that was added to the event. */
  metadata: EventMetadata;
  outcome: 'unreachable' | 'rejected';
}

@Injectable({
  providedIn: 'root'
})
export class ErrorReportingService {
  static beforeSend(metaData: EventMetadata, event: Event, unhandled: boolean): any {
    if (typeof event.request.url === 'string') {
      event.request.url = ErrorReportingService.redactAccessToken(event.request.url as string);
    }
    event.breadcrumbs = event.breadcrumbs.map(breadcrumb => {
      if (breadcrumb.type === 'navigation' && breadcrumb.metadata && typeof breadcrumb.metadata.from === 'string') {
        breadcrumb.metadata.from = ErrorReportingService.redactAccessToken(breadcrumb.metadata.from);
        breadcrumb.metadata.to = ErrorReportingService.redactAccessToken(breadcrumb.metadata.to);
      }
      return breadcrumb;
    });
    if (unhandled) {
      event.severity = 'error';
      event.unhandled = true;
    }

    for (const tabName in metaData) {
      if (metaData.hasOwnProperty(tabName)) {
        event.addMetadata(tabName, metaData[tabName]);
      }
    }
  }

  /**
   * Takes any value and normalizes it by converting it to an object. If it is already an object that is not null and is
   * not an array, the object is returned. Otherwise the value is converted to a string, an error is constructed with a
   * message that includes that string, and that error is returned.
   */
  static normalizeError(error: unknown): object {
    if (typeof error !== 'object' || error == null || Array.isArray(error)) {
      // using String(value) rather than plain string concatenation, because concatenating a symbol throws an error
      return new Error('Unknown error: ' + String(error));
    } else return error;
  }

  private static redactAccessToken(url: string): string {
    return url.replace(/^(.*#access_token=).*$/, '$1redacted_for_error_report');
  }

  private readonly _undelivered$ = new Subject<UndeliveredReport>();
  /** Reports that failed to be delivered. Bugsnag drops these, so a subscriber has to keep them to send them later. */
  readonly undelivered$: Observable<UndeliveredReport> = this._undelivered$.asObservable();

  private metadata: EventMetadata = {};

  constructor(private readonly bugsnagService: BugsnagService) {}

  addMeta(data: object, tabName: string = 'custom'): void {
    this.metadata[tabName] = { ...this.metadata[tabName], ...data };
  }

  notify(error: NotifiableError, callback?: (err: any, report: any) => void, unhandled: boolean = true): void {
    const metadata: EventMetadata = { ...this.metadata };
    void this.bugsnagService
      .notify(error, event => ErrorReportingService.beforeSend(metadata, event, unhandled))
      .then(({ outcome, event, error: deliveryError }: DeliveryResult) => {
        if (event != null && (outcome === 'unreachable' || outcome === 'rejected')) {
          this._undelivered$.next({ event: event, metadata: metadata, outcome: outcome });
        }
        callback?.(deliveryError, event);
      });
  }

  silentError(message: string, metadata?: object): void {
    if (metadata != null) {
      this.addMeta(metadata);
    }
    this.notify({ name: 'Silent Error', message: message }, undefined, false);
    console.error(message);
  }
}
