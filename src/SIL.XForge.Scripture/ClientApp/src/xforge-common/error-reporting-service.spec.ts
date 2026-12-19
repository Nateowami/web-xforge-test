import { Injector } from '@angular/core';
import { Breadcrumb, Event } from '@bugsnag/js';
import { anything, instance, mock, when } from 'ts-mockito';
import { BugsnagService, DeliveryOutcome, DeliveryResult } from './bugsnag.service';
import { ErrorReportingService, PENDING_ERROR_REPORTS, PendingErrorReport } from './error-reporting.service';
import { MemoryOfflineStore } from './memory-offline-store';
import { OfflineStore } from './offline-store';

describe('ErrorReportingService', () => {
  it('should redact the access_token from the breadcrumb and request URLs', async () => {
    const event = Event.create(
      new Error('some error'),
      false,
      {
        severity: 'error',
        unhandled: false,
        severityReason: {
          type: 'blah',
          blah: 'blah'
        }
      },
      'some component',
      3
    );

    event.breadcrumbs = [
      {
        type: 'navigation',
        metadata: {
          from: 'http://localhost:5000/somewhere&access_token=thing',
          to: 'http://localhost:5000/somewhere'
        },
        message: '',
        timestamp: new Date()
      },
      {
        type: 'navigation',
        metadata: {
          from: 'http://localhost:5000/projects#access_token=secret',
          to: 'http://localhost:5000/projects'
        },
        message: '',
        timestamp: new Date()
      }
    ];
    event.request = { url: 'http://localhost:5000/projects#access_token=12345' };

    ErrorReportingService.beforeSend({}, event, true);
    expect(event.breadcrumbs[0].metadata.from).toEqual('http://localhost:5000/somewhere&access_token=thing');
    expect(event.breadcrumbs[0].metadata.to).toEqual('http://localhost:5000/somewhere');
    expect(event.breadcrumbs[1].metadata.from).toEqual(
      'http://localhost:5000/projects#access_token=redacted_for_error_report'
    );
    expect(event.breadcrumbs[1].metadata.to).toEqual('http://localhost:5000/projects');
    expect(event.request.url).toEqual('http://localhost:5000/projects#access_token=redacted_for_error_report');
  });
});

describe('ErrorReportingService pending reports', () => {
  it('stores a report that could not be delivered and sends it as the original report later', async () => {
    const env = new TestEnvironment();
    env.service.addMeta({ eventId: 'event01' });
    env.outcome = 'unreachable';
    env.service.notify(new Error('offline error'));
    await env.settle();

    expect((await env.pendingReports).length).toBe(1);
    expect(env.sentEvents.length).toBe(1);
    const original = env.sentEvents[0];

    // Things changed while waiting to get back online
    env.service.addMeta({ eventId: 'event02' });
    env.now = new Date('2020-07-31T00:00:00.000Z');
    env.lastBreadcrumb = 'back online';
    env.outcome = 'delivered';
    await env.service.sendPendingReports();
    await env.settle();

    expect((await env.pendingReports).length).toBe(0);
    expect(env.sentEvents.length).toBe(2);
    const resent = env.sentEvents[1];
    expect(resent.errors[0].errorMessage).toEqual('offline error');
    // Bugsnag sends the event as JSON, so compare what would be sent
    expect(JSON.stringify(resent.errors)).toEqual(JSON.stringify(original.errors));
    expect(resent.getMetadata('custom', 'eventId')).toEqual('event01');
    expect(resent.getMetadata('delivery')).toEqual({ delayed: true, rejections: 0 });
    expect(resent.breadcrumbs.map(b => b.message)).toEqual(['before the error']);
    expect(JSON.stringify(resent.breadcrumbs)).toEqual(JSON.stringify(original.breadcrumbs));
    expect(new Date(resent.device.time!).toISOString()).toEqual(env.errorTime.toISOString());
    expect(resent.unhandled).toBe(true);
    expect(resent.severity).toEqual('error');
  });

  it('does not store reports that were delivered', async () => {
    const env = new TestEnvironment();
    env.service.notify(new Error('online error'));
    await env.settle();

    expect(env.sentEvents.length).toBe(1);
    expect((await env.pendingReports).length).toBe(0);
  });

  it('gives up on a report after Bugsnag rejects it repeatedly', async () => {
    const env = new TestEnvironment();
    env.outcome = 'rejected';
    env.service.notify(new Error('rejected error'));
    await env.settle();
    expect((await env.pendingReports).length).toBe(1);
    expect((await env.pendingReports)[0].rejections).toBe(1);

    await env.service.sendPendingReports();
    await env.settle();
    expect((await env.pendingReports).length).toBe(1);
    expect((await env.pendingReports)[0].rejections).toBe(2);

    await env.service.sendPendingReports();
    await env.settle();
    expect((await env.pendingReports).length).toBe(0);
    expect(env.sentEvents.length).toBe(3);
  });

  it('keeps reports without counting it against them while Bugsnag is still unreachable', async () => {
    const env = new TestEnvironment();
    env.outcome = 'unreachable';
    for (let i = 0; i < 3; i++) {
      env.service.notify(new Error('offline error ' + i));
    }
    await env.settle();

    // e.g. the app reports being online at each start, on a network without internet access
    for (let i = 0; i < 5; i++) {
      await env.service.sendPendingReports();
      await env.settle();
    }
    const pendingReports = await env.pendingReports;
    expect(pendingReports.length).toBe(3);
    expect(pendingReports.map(r => r.rejections)).toEqual([0, 0, 0]);
    // The rest would fail too, so only one is attempted each time
    expect(env.notifyCount).toBe(3 + 5);

    env.outcome = 'delivered';
    await env.service.sendPendingReports();
    await env.settle();
    expect((await env.pendingReports).length).toBe(0);
  });

  it('limits how many reports are stored', async () => {
    const env = new TestEnvironment();
    env.outcome = 'unreachable';
    for (let i = 0; i < 8; i++) {
      env.service.notify(new Error('offline error ' + i));
      await env.settle();
    }

    expect((await env.pendingReports).length).toBe(5);
  });

  it('limits how many reports are stored when several fail at the same time', async () => {
    const env = new TestEnvironment();
    env.outcome = 'unreachable';
    for (let i = 0; i < 8; i++) {
      env.service.notify(new Error('offline error ' + i));
    }
    await env.settle();

    expect((await env.pendingReports).length).toBe(5);
  });

  it('keeps the remaining reports when Bugsnag cancels one instead of sending it', async () => {
    const env = new TestEnvironment();
    env.outcome = 'unreachable';
    for (let i = 0; i < 3; i++) {
      env.service.notify(new Error('offline error ' + i));
    }
    await env.settle();
    expect((await env.pendingReports).length).toBe(3);

    // e.g. Bugsnag's limit of events per page is reached after sending the first one
    env.outcomes = ['delivered', 'cancelled'];
    await env.service.sendPendingReports();
    await env.settle();
    const pendingReports = await env.pendingReports;
    expect(pendingReports.map(r => r.errors[0].errorMessage)).toEqual(['offline error 1', 'offline error 2']);
    expect(pendingReports.map(r => r.rejections)).toEqual([0, 0]);
    // Bugsnag would cancel the rest too, so they are not attempted
    expect(env.notifyCount).toBe(5);

    env.outcome = 'delivered';
    await env.service.sendPendingReports();
    await env.settle();
    expect((await env.pendingReports).length).toBe(0);
  });

  it('sends each report from only one tab when several come online at the same time', async () => {
    const env = new TestEnvironment();
    env.outcome = 'unreachable';
    for (let i = 0; i < 3; i++) {
      env.service.notify(new Error('offline error ' + i));
    }
    await env.settle();
    // Another tab shares the stored reports, but not the service instance
    const otherTab = env.createService();

    env.outcome = 'delivered';
    await Promise.all([env.service.sendPendingReports(), otherTab.sendPendingReports()]);
    await env.settle();

    expect((await env.pendingReports).length).toBe(0);
    expect(env.notifyCount).toBe(3 + 3);
  });

  it('limits how many reports are stored when several tabs fail at the same time', async () => {
    const env = new TestEnvironment();
    const otherTab = env.createService();
    env.outcome = 'unreachable';
    for (let i = 0; i < 4; i++) {
      env.service.notify(new Error('offline error ' + i));
      otherTab.notify(new Error('other tab offline error ' + i));
    }
    await env.settle();

    expect((await env.pendingReports).length).toBe(5);
  });

  it('does not store reports that Bugsnag cancels', async () => {
    const env = new TestEnvironment();
    env.outcome = 'cancelled';
    env.service.notify(new Error('throttled error'));
    await env.settle();

    expect((await env.pendingReports).length).toBe(0);
  });

  it('passes the delivery result to the callback', async () => {
    const env = new TestEnvironment();
    env.outcome = 'unreachable';
    const callback = jasmine.createSpy('callback');
    env.service.notify(new Error('offline error'), callback);
    await env.settle();

    expect(callback).toHaveBeenCalledOnceWith(env.deliveryError, env.sentEvents[0]);
  });

  it('stores errors and circular references in metadata the way Bugsnag would send them', async () => {
    const env = new TestEnvironment();
    const circular: any = { name: 'circular' };
    circular.self = circular;
    env.service.addMeta({ error: new Error('metadata error'), circular });
    env.outcome = 'unreachable';
    env.service.notify(new Error('offline error'));
    await env.settle();

    const pendingReports = await env.pendingReports;
    expect(pendingReports.length).toBe(1);
    expect(pendingReports[0].metadata.custom).toEqual({
      error: { name: 'Error', message: 'metadata error' },
      circular: { name: 'circular', self: '[Circular]' }
    });
  });
});

class TestEnvironment {
  readonly offlineStore = new MemoryOfflineStore();
  readonly mockedBugsnagService = mock(BugsnagService);
  readonly service: ErrorReportingService;
  /** The events that Bugsnag would send, after the onError callback modified them. */
  readonly sentEvents: Event[] = [];
  readonly errorTime = new Date('2020-07-30T01:15:59.000Z');
  readonly deliveryError = new Error('Request failed with status 0');
  readonly rejectionError = new Error('Request failed with status 400');
  /** The outcome of each call to notify, until the queue in outcomes is used up. */
  outcome: DeliveryOutcome = 'delivered';
  outcomes: DeliveryOutcome[] = [];
  notifyCount = 0;
  now = this.errorTime;
  lastBreadcrumb = 'before the error';

  constructor() {
    when(this.mockedBugsnagService.notify(anything(), anything())).thenCall(
      async (error: Error, onError: (event: Event) => void): Promise<DeliveryResult> => {
        this.notifyCount++;
        const outcome = this.outcomes.shift() ?? this.outcome;
        // The event as Bugsnag creates it, from the app's current state
        const event = Event.create(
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
        if (outcome === 'cancelled') return { outcome, event };
        onError(event);
        this.sentEvents.push(event);
        if (outcome === 'unreachable') return { outcome, event, error: this.deliveryError };
        if (outcome === 'rejected') return { outcome, event, error: this.rejectionError };
        return { outcome, event };
      }
    );
    this.service = this.createService();
  }

  /** Creates another instance of the service, as another tab would have, using the same offline store. */
  createService(): ErrorReportingService {
    const injector = Injector.create({ providers: [{ provide: OfflineStore, useValue: this.offlineStore }] });
    return new ErrorReportingService(instance(this.mockedBugsnagService), injector);
  }

  get pendingReports(): Promise<PendingErrorReport[]> {
    return this.offlineStore.getAll<PendingErrorReport>(PENDING_ERROR_REPORTS);
  }

  /** Waits for the reports to be stored in the offline store, including waiting for the locks to be released. */
  async settle(): Promise<void> {
    let locks: LockManagerSnapshot;
    do {
      await new Promise(resolve => setTimeout(resolve));
      locks = await navigator.locks.query();
    } while ((locks.held?.length ?? 0) + (locks.pending?.length ?? 0) > 0);
  }
}
