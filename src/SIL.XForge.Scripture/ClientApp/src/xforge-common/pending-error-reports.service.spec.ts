import { DestroyRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Breadcrumb, Event } from '@bugsnag/js';
import { BehaviorSubject, Subject } from 'rxjs';
import { anything, instance, mock, when } from 'ts-mockito';
import { BugsnagService, DeliveryOutcome, DeliveryResult } from './bugsnag.service';
import { ErrorReportingService, EventMetadata, UndeliveredReport } from './error-reporting.service';
import { MemoryOfflineStore } from './memory-offline-store';
import { OnlineStatusService } from './online-status.service';
import {
  PENDING_ERROR_REPORTS,
  PendingErrorReport,
  PendingErrorReportsService,
  SEND_TIMEOUT_MS
} from './pending-error-reports.service';

describe('PendingErrorReportsService', () => {
  it('stores a report that could not be delivered and sends it as the original report once online', async () => {
    const env = new TestEnvironment();
    const original: Event = env.createEvent(new Error('offline error'));
    original.severity = 'error';
    original.unhandled = true;
    original.context = '/projects';
    original.request = { url: 'http://localhost:5000/projects' };
    original.setUser('user01', undefined, 'User 01');
    env.undelivered$.next({ event: original, metadata: { custom: { eventId: 'event01' } }, outcome: 'unreachable' });
    await env.settle();
    expect((await env.pendingReports).length).toBe(1);
    expect(env.sentEvents.length).toBe(0);

    // Change the app's current state, which should not end up in the resent report
    env.now = new Date('2020-07-31T00:00:00.000Z');
    env.lastBreadcrumb = 'back online';
    // SUT
    await env.comeOnline();

    expect((await env.pendingReports).length).toBe(0);
    expect(env.sentEvents.length).toBe(1);
    const resent: Event = env.sentEvents[0];
    // Bugsnag sends the event as JSON, so compare what would be sent
    expect(JSON.stringify(resent.errors)).toEqual(JSON.stringify(original.errors));
    expect(JSON.stringify(resent.breadcrumbs)).toEqual(JSON.stringify(original.breadcrumbs));
    expect(resent.breadcrumbs.map(b => b.message)).toEqual(['before the error']);
    expect(JSON.stringify(resent.device)).toEqual(JSON.stringify(original.device));
    expect(resent.getMetadata('custom', 'eventId')).toEqual('event01');
    expect(resent.getMetadata('delivery')).toEqual({ delayed: true, rejections: 0 });
    expect(resent.unhandled).toBe(true);
    expect(resent.severity).toEqual('error');
    expect(resent.context).toEqual('/projects');
    expect(resent.request).toEqual(original.request);
    expect(resent.getUser().id).toEqual('user01');
  });

  it('sends reports from a previous session when the app starts online', async () => {
    const env = new TestEnvironment();
    await env.failToDeliver(1);

    env.online$.next(true);
    env.createService();
    await env.settle();

    expect((await env.pendingReports).length).toBe(0);
    expect(env.sentEvents.length).toBe(1);
  });

  it('only sends when the online status changes to online', async () => {
    const env = new TestEnvironment();
    await env.comeOnline();
    await env.failToDeliver(1);

    // The online status is emitted again without changing
    env.online$.next(true);
    await env.settle();
    expect(env.notifyCount).toBe(0);

    env.online$.next(false);
    await env.settle();
    expect(env.notifyCount).toBe(0);

    await env.comeOnline();
    expect(env.notifyCount).toBe(1);
  });

  it('gives up on a report after Bugsnag rejects it repeatedly', async () => {
    const env = new TestEnvironment();
    await env.failToDeliver(1, { outcome: 'rejected' });
    expect((await env.pendingReports).map(r => r.rejections)).toEqual([1]);

    env.outcome = 'rejected';
    await env.comeOnline();
    expect((await env.pendingReports).map(r => r.rejections)).toEqual([2]);

    await env.comeOnline();
    expect((await env.pendingReports).length).toBe(0);
    expect(env.notifyCount).toBe(2);
  });

  it('keeps reports without counting it against them while Bugsnag is still unreachable', async () => {
    const env = new TestEnvironment();
    await env.failToDeliver(3);

    // e.g. the app reports being online at each start, on a network without internet access
    env.outcome = 'unreachable';
    for (let i = 0; i < 5; i++) {
      await env.comeOnline();
    }
    expect((await env.pendingReports).map(r => r.rejections)).toEqual([0, 0, 0]);
    // The rest would fail too, so only one is attempted each time
    expect(env.notifyCount).toBe(5);

    env.outcome = 'delivered';
    await env.comeOnline();
    expect((await env.pendingReports).length).toBe(0);
  });

  it('keeps the remaining reports when Bugsnag cancels one instead of sending it', async () => {
    const env = new TestEnvironment();
    await env.failToDeliver(3);

    // e.g. Bugsnag's limit of events per page is reached after sending the first one
    env.outcomes = ['delivered', 'cancelled'];
    await env.comeOnline();
    const pendingReports: PendingErrorReport[] = await env.pendingReports;
    expect(pendingReports.map(r => r.errors[0].errorMessage)).toEqual(['offline error 1', 'offline error 2']);
    expect(pendingReports.map(r => r.rejections)).toEqual([0, 0]);
    // Bugsnag would cancel the rest too, so they are not attempted
    expect(env.notifyCount).toBe(2);
  });

  it('keeps the reports and stops sending when a request stalls, so that they can be sent later', async () => {
    const env = new TestEnvironment();
    await env.failToDeliver(2);

    env.stalled = true;
    await env.comeOnlineUntilSendTimeout();
    expect((await env.pendingReports).map(r => r.rejections)).toEqual([0, 0]);
    expect(env.notifyCount).toBe(1);

    // This only sends anything if the stalled request no longer holds the lock
    env.stalled = false;
    await env.comeOnline();
    expect((await env.pendingReports).length).toBe(0);
    expect(env.notifyCount).toBe(3);
  });

  it('limits how many reports are stored when several fail at the same time in several tabs', async () => {
    const env = new TestEnvironment();
    // A second tab, sharing the stored reports. It gets the same failures, so 8 reports compete for 5 places.
    env.createService();
    await env.failToDeliver(4);

    expect((await env.pendingReports).length).toBe(5);
  });

  it('sends each report from only one tab when several come online at the same time', async () => {
    const env = new TestEnvironment();
    await env.failToDeliver(3);
    env.createService();

    await env.comeOnline();

    expect((await env.pendingReports).length).toBe(0);
    expect(env.notifyCount).toBe(3);
  });

  it('stores errors and circular references in metadata the way Bugsnag would send them', async () => {
    const env = new TestEnvironment();
    const circular: any = { name: 'circular' };
    circular.self = circular;
    await env.failToDeliver(1, { metadata: { custom: { error: new Error('metadata error'), circular: circular } } });

    expect((await env.pendingReports)[0].metadata.custom).toEqual({
      error: { name: 'Error', message: 'metadata error' },
      circular: { name: 'circular', self: '[Circular]' }
    });
  });
});

class TestEnvironment {
  readonly offlineStore = new MemoryOfflineStore();
  readonly mockedBugsnagService = mock(BugsnagService);
  readonly mockedErrorReportingService = mock(ErrorReportingService);
  readonly mockedOnlineStatusService = mock(OnlineStatusService);
  readonly undelivered$ = new Subject<UndeliveredReport>();
  readonly online$ = new BehaviorSubject<boolean>(false);
  /** The events that Bugsnag would send, after the onError callback modified them. */
  readonly sentEvents: Event[] = [];
  /** The outcome of calls to notify when none are queued in `outcomes`. */
  outcome: DeliveryOutcome = 'delivered';
  /** The outcomes of the next calls to notify, in order. */
  outcomes: DeliveryOutcome[] = [];
  /** Whether calls to notify never report back. */
  stalled = false;
  notifyCount = 0;
  now = new Date('2020-07-30T01:15:59.000Z');
  lastBreadcrumb = 'before the error';

  constructor() {
    when(this.mockedErrorReportingService.undelivered$).thenReturn(this.undelivered$);
    when(this.mockedOnlineStatusService.onlineStatus$).thenReturn(this.online$);
    when(this.mockedBugsnagService.notify(anything(), anything())).thenCall(
      async (error: Error, onError: (event: Event) => void): Promise<DeliveryResult> => {
        this.notifyCount++;
        if (this.stalled) return new Promise<DeliveryResult>(() => {});
        const outcome: DeliveryOutcome = this.outcomes.shift() ?? this.outcome;
        const event: Event = this.createEvent(error);
        if (outcome !== 'cancelled') {
          onError(event);
          this.sentEvents.push(event);
        }
        return { outcome: outcome, event: event };
      }
    );
    this.createService();
  }

  get pendingReports(): Promise<PendingErrorReport[]> {
    return this.offlineStore.getAll<PendingErrorReport>(PENDING_ERROR_REPORTS);
  }

  /** Creates an instance of the service, as each tab or session has, using the same offline store. */
  createService(): PendingErrorReportsService {
    return new PendingErrorReportsService(
      instance(this.mockedBugsnagService),
      this.offlineStore,
      instance(this.mockedErrorReportingService),
      instance(this.mockedOnlineStatusService),
      TestBed.inject(DestroyRef)
    );
  }

  /** Creates an event as Bugsnag does, from the app's current state. */
  createEvent(error: Error): Event {
    const event: Event = Event.create(
      error,
      true,
      { severity: 'warning', unhandled: false, severityReason: { type: 'handledException' } },
      'notify',
      1
    );
    event.breadcrumbs = [
      Object.assign(new Breadcrumb(), { message: this.lastBreadcrumb, type: 'log', timestamp: this.now })
    ];
    event.device = { time: this.now };
    return event;
  }

  /** Has a number of new reports fail to be delivered at the same time. */
  async failToDeliver(
    count: number,
    {
      outcome = 'unreachable',
      metadata = {}
    }: { outcome?: UndeliveredReport['outcome']; metadata?: EventMetadata } = {}
  ): Promise<void> {
    for (let i = 0; i < count; i++) {
      const event: Event = this.createEvent(new Error('offline error ' + i));
      this.undelivered$.next({ event: event, metadata: metadata, outcome: outcome });
    }
    await this.settle();
  }

  async comeOnline(): Promise<void> {
    this.online$.next(false);
    this.online$.next(true);
    await this.settle();
  }

  /** Comes online with a stalled request, and skips ahead to when the service stops waiting for it. */
  async comeOnlineUntilSendTimeout(): Promise<void> {
    const previousNotifyCount: number = this.notifyCount;
    jasmine.clock().install();
    try {
      this.online$.next(false);
      this.online$.next(true);
      // Web Locks are granted asynchronously, which the mock clock does not control
      while (this.notifyCount === previousNotifyCount) await navigator.locks.query();
      jasmine.clock().tick(SEND_TIMEOUT_MS);
    } finally {
      jasmine.clock().uninstall();
    }
    await this.settle();
  }

  /** Waits for the service to finish storing and sending, which it does while holding locks. */
  async settle(): Promise<void> {
    let locks: LockManagerSnapshot;
    do {
      await new Promise(resolve => setTimeout(resolve));
      locks = await navigator.locks.query();
    } while ((locks.held?.length ?? 0) + (locks.pending?.length ?? 0) > 0);
  }
}
