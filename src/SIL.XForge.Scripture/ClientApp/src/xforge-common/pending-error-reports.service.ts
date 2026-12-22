import { DestroyRef, Injectable } from '@angular/core';
import { Breadcrumb, Event } from '@bugsnag/js';
import safeJsonStringify from '@bugsnag/safe-json-stringify';
import { pick } from 'lodash-es';
import { firstValueFrom, from, of } from 'rxjs';
import { distinctUntilChanged, filter, timeout } from 'rxjs/operators';
import { BugsnagService, DeliveryOutcome } from './bugsnag.service';
import { ErrorReportingService, EventMetadata, UndeliveredReport } from './error-reporting.service';
import { OfflineData, OfflineStore } from './offline-store';
import { OnlineStatusService } from './online-status.service';
import { quietTakeUntilDestroyed } from './util/rxjs-util';
import { objectId } from './utils';

/** IndexedDB collection holding error reports that could not be delivered, e.g. because the user was offline. */
export const PENDING_ERROR_REPORTS = 'pending_error_reports';

/** The properties of a Bugsnag event that are stored and restored unchanged. Device includes the time of the error. */
const EVENT_PROPERTIES = [
  'errors',
  'severity',
  'unhandled',
  'context',
  'groupingHash',
  'app',
  'device',
  'request'
] as const;
type EventProperties = Pick<Event, (typeof EVENT_PROPERTIES)[number]>;

/** The parts of a Bugsnag event needed to send it again later as the same report. */
export interface PendingErrorReport extends OfflineData, EventProperties {
  /** How many times Bugsnag's server has rejected this report. Failing to reach it does not count. */
  rejections: number;
  breadcrumbs: (Pick<Breadcrumb, 'type' | 'message' | 'metadata'> & { timestamp: string })[];
  metadata: EventMetadata;
  user: ReturnType<Event['getUser']>;
}

/** Resent reports count towards Bugsnag's limit of events per page, so only keep a few to leave room for new errors. */
const MAX_PENDING_REPORTS = 5;
/** Drop a report after Bugsnag's server rejects it this many times, as it will probably never accept it. */
const MAX_REJECTIONS = 3;
/** How long to wait for a stored report to be sent, so that a stalled request does not hold the send lock forever. */
export const SEND_TIMEOUT_MS = 60_000;
/** Names of the Web Locks that coordinate the app's tabs, which all share the same stored reports. */
const SEND_LOCK = 'sf_pending_error_reports_send';
const WRITE_LOCK = 'sf_pending_error_reports_write';

/**
 * Runs the task while holding a lock shared by all of the app's tabs, including this one. With ifAvailable, the task is
 * skipped if the lock is already held. Where Web Locks are unavailable, the task just runs; at worst a report is sent
 * twice, or slightly too many are stored.
 */
async function withLock(name: string, options: LockOptions, task: () => Promise<void>): Promise<void> {
  if (navigator.locks == null) return task();
  await navigator.locks.request(name, options, async lock => {
    if (lock != null) await task();
  });
}

function createReport({ event, metadata, outcome }: UndeliveredReport): PendingErrorReport {
  const report: PendingErrorReport = {
    ...pick(event, EVENT_PROPERTIES),
    id: objectId(),
    rejections: outcome === 'rejected' ? 1 : 0,
    breadcrumbs: event.breadcrumbs.map(b => ({
      ...pick(b, ['type', 'message', 'metadata']),
      timestamp: new Date(b.timestamp).toISOString()
    })),
    metadata: metadata,
    user: event.getUser()
  };
  // Serialize the way Bugsnag does, which keeps the name and message of errors and replaces circular references, and
  // drops anything IndexedDB cannot store, such as functions
  return JSON.parse(safeJsonStringify(report));
}

/** Makes a newly created event match the report that failed to send, rather than the app's current state. */
function restoreEvent(event: Event, report: PendingErrorReport): void {
  const target: EventProperties = event;
  EVENT_PROPERTIES.forEach(<K extends keyof EventProperties>(key: K) => (target[key] = report[key]));
  event.breadcrumbs = report.breadcrumbs.map(b =>
    Object.assign(new Breadcrumb(), { ...b, timestamp: new Date(b.timestamp) })
  );
  for (const [tabName, tab] of Object.entries(report.metadata)) {
    event.addMetadata(tabName, tab);
  }
  event.addMetadata('delivery', { delayed: true, rejections: report.rejections });
  event.setUser(report.user.id, report.user.email, report.user.name);
}

/**
 * Keeps error reports that could not be delivered, usually because the user is offline, and sends them when the app is
 * online again, including in a later session. Bugsnag's browser client does not do this itself.
 */
@Injectable({
  providedIn: 'root'
})
export class PendingErrorReportsService {
  constructor(
    private readonly bugsnagService: BugsnagService,
    private readonly offlineStore: OfflineStore,
    errorReportingService: ErrorReportingService,
    onlineStatusService: OnlineStatusService,
    destroyRef: DestroyRef
  ) {
    errorReportingService.undelivered$
      .pipe(quietTakeUntilDestroyed(destroyRef))
      .subscribe(undelivered => void this.store(undelivered));

    onlineStatusService.onlineStatus$
      .pipe(
        distinctUntilChanged(),
        filter(isOnline => isOnline),
        quietTakeUntilDestroyed(destroyRef)
      )
      .subscribe(() => void this.sendAll());
  }

  private async store(undelivered: UndeliveredReport): Promise<void> {
    try {
      // The lock stops reports that fail at the same time from all getting past the limit
      await withLock(WRITE_LOCK, {}, async () => {
        const storedIds: string[] = await this.offlineStore.getAllIds(PENDING_ERROR_REPORTS);
        if (storedIds.length >= MAX_PENDING_REPORTS) return;
        await this.offlineStore.put(PENDING_ERROR_REPORTS, createReport(undelivered));
      });
    } catch (error) {
      console.error('Unable to store error report for sending later', error);
    }
  }

  private async sendAll(): Promise<void> {
    try {
      // If the reports are already being sent, by this tab or another, there is nothing to do
      await withLock(SEND_LOCK, { ifAvailable: true }, async () => {
        for (const report of await this.offlineStore.getAll<PendingErrorReport>(PENDING_ERROR_REPORTS)) {
          if (!(await this.send(report))) break;
        }
      });
    } catch (error) {
      console.error('Unable to send pending error reports', error);
    }
  }

  /** Sends a stored report, and returns whether it is worth trying to send more. */
  private async send(report: PendingErrorReport): Promise<boolean> {
    const error = report.errors[0];
    const delivery: Promise<DeliveryOutcome> = this.bugsnagService
      .notify({ name: error?.errorClass ?? 'Error', message: error?.errorMessage ?? '' }, event =>
        restoreEvent(event, report)
      )
      .then(result => result.outcome);
    const outcome: DeliveryOutcome | 'timedOut' = await firstValueFrom(
      from(delivery).pipe(timeout({ first: SEND_TIMEOUT_MS, with: () => of('timedOut' as const) }))
    );
    // Still offline (the app can think it is online before it finds out otherwise), the connection is too poor, or
    // Bugsnag will cancel the rest too. In each case, keep them all as they are for the next time the app comes online.
    if (outcome === 'unreachable' || outcome === 'timedOut' || outcome === 'cancelled') return false;

    const rejections: number = outcome === 'rejected' ? report.rejections + 1 : report.rejections;
    if (outcome === 'delivered' || rejections >= MAX_REJECTIONS) {
      await this.offlineStore.delete(PENDING_ERROR_REPORTS, report.id);
    } else {
      const updatedReport: PendingErrorReport = { ...report, rejections: rejections };
      await this.offlineStore.put(PENDING_ERROR_REPORTS, updatedReport);
    }
    return true;
  }
}
