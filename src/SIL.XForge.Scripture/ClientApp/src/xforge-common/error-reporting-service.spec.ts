import { Event } from '@bugsnag/js';
import { anything, instance, mock, when } from 'ts-mockito';
import { BugsnagService, DeliveryResult } from './bugsnag.service';
import { ErrorReportingService, UndeliveredReport } from './error-reporting.service';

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

  it('emits reports that could not be delivered, with the metadata they were sent with', async () => {
    for (const outcome of ['unreachable', 'rejected'] as const) {
      const env = new TestEnvironment();
      const deliveryError = new Error('delivery failed');
      env.result = { outcome: outcome, event: env.event, error: deliveryError };
      const callback = jasmine.createSpy('callback');
      env.service.addMeta({ eventId: 'event01' });
      env.service.notify(new Error('some error'), callback);
      env.service.addMeta({ eventId: 'event02' });
      await Promise.resolve();

      expect(env.undelivered).toEqual([
        { event: env.event, metadata: { custom: { eventId: 'event01' } }, outcome: outcome }
      ]);
      expect(env.event.getMetadata('custom', 'eventId')).toEqual('event01');
      expect(callback).toHaveBeenCalledOnceWith(deliveryError, env.event);
    }
  });

  it('does not emit reports that were delivered or cancelled', async () => {
    for (const outcome of ['delivered', 'cancelled'] as const) {
      const env = new TestEnvironment();
      env.result = { outcome: outcome, event: env.event };
      const callback = jasmine.createSpy('callback');
      env.service.notify(new Error('some error'), callback);
      await Promise.resolve();

      expect(env.undelivered).toEqual([]);
      expect(callback).toHaveBeenCalledOnceWith(undefined, env.event);
    }
  });
});

class TestEnvironment {
  readonly mockedBugsnagService = mock(BugsnagService);
  readonly service = new ErrorReportingService(instance(this.mockedBugsnagService));
  readonly event: Event = Event.create(
    new Error('some error'),
    true,
    { severity: 'warning', unhandled: false, severityReason: { type: 'handledException' } },
    'notify',
    1
  );
  readonly undelivered: UndeliveredReport[] = [];
  result: DeliveryResult = { outcome: 'delivered', event: this.event };

  constructor() {
    when(this.mockedBugsnagService.notify(anything(), anything())).thenCall(
      (_error: Error, onError: (event: Event) => void): Promise<DeliveryResult> => {
        onError(this.event);
        return Promise.resolve(this.result);
      }
    );
    this.service.undelivered$.subscribe(report => this.undelivered.push(report));
  }
}
