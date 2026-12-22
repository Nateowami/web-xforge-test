import { fakeAsync, tick } from '@angular/core/testing';
import Bugsnag, { Client, Event } from '@bugsnag/js';
import { BugsnagService, DeliveryResult } from './bugsnag.service';

describe('BugsnagService', () => {
  it('reports errors as cancelled when Bugsnag is not started', async () => {
    const service = new BugsnagService();
    let onErrorCalls = 0;

    const result = await service.notify(new Error('some error'), () => onErrorCalls++);

    expect(result).toEqual({ outcome: 'cancelled' });
    expect(onErrorCalls).toBe(0);
  });

  describe('when started', () => {
    it('reports a delivered event, after letting onError modify it', async () => {
      const env = new TestEnvironment();

      const result = await env.service.notify(new Error('some error'), event => event.addMetadata('tab', { a: 1 }));

      expect(result.outcome).toEqual('delivered');
      expect(result.error).toBeUndefined();
      expect(env.sentEvents.length).toBe(1);
      expect(result.event).toBe(env.sentEvents[0]);
      expect(result.event!.getMetadata('tab', 'a')).toBe(1);
    });

    [
      { status: 0, source: 'the browser, without a service worker' },
      { status: 504, source: "Angular's service worker, which answers for a server it cannot reach" }
    ].forEach(({ status, source }) =>
      it(`reports a delivery that got no response as unreachable, given status ${status} from ${source}`, async () => {
        const env = new TestEnvironment();
        env.deliveryError = new Error(`Request failed with status ${status}`);

        const result = await env.service.notify(new Error('some error'), () => {});

        expect(result.outcome).toEqual('unreachable');
        expect(result.error).toBe(env.deliveryError);
        expect(result.event).toBe(env.sentEvents[0]);
      })
    );

    it('reports a delivery that Bugsnag responded to with an error status as rejected', async () => {
      const env = new TestEnvironment();
      env.deliveryError = new Error('Request failed with status 400');

      const result = await env.service.notify(new Error('some error'), () => {});

      expect(result.outcome).toEqual('rejected');
      expect(result.error).toBe(env.deliveryError);
    });

    it('reports a delivery that takes minutes to fail as unreachable, with its event', fakeAsync(() => {
      // On a connection that drops packets, the browser can take this long to give up on the request
      const deliveryDelayMs = 5 * 60_000;
      const env = new TestEnvironment({ deliveryDelayMs: deliveryDelayMs });
      env.deliveryError = new Error('Request failed with status 0');
      let result: DeliveryResult | undefined;
      void env.service.notify(new Error('some error'), () => {}).then(r => (result = r));

      tick(deliveryDelayMs - 1);
      expect(result).toBeUndefined();
      tick(1);
      expect(result).toEqual({ outcome: 'unreachable', event: env.sentEvents[0], error: env.deliveryError });
    }));

    it('reports an event cancelled by its limit of events per page as cancelled, not delivered', async () => {
      // Bugsnag calls back without an error both when it delivers an event and when it cancels one
      const env = new TestEnvironment({ maxEvents: 1 });
      await env.service.notify(new Error('first error'), () => {});
      let onErrorCalls = 0;

      const result = await env.service.notify(new Error('second error'), () => onErrorCalls++);

      expect(result.outcome).toEqual('cancelled');
      expect(onErrorCalls).toBe(0);
      expect(env.sentEvents.length).toBe(1);
    });

    it('counts failed deliveries towards the limit of events per page', async () => {
      const env = new TestEnvironment({ maxEvents: 1 });
      env.deliveryError = new Error('Request failed with status 0');
      await env.service.notify(new Error('first error'), () => {});
      env.deliveryError = null;

      const result = await env.service.notify(new Error('second error'), () => {});

      expect(result.outcome).toEqual('cancelled');
    });

    it('still delivers an event when onError throws', async () => {
      const env = new TestEnvironment();

      const result = await env.service.notify(new Error('some error'), () => {
        throw new Error('onError failed');
      });

      expect(result.outcome).toEqual('delivered');
      expect(env.sentEvents.length).toBe(1);
    });
  });
});

/** Runs the real Bugsnag client, with its delivery replaced so nothing is sent over the network. */
class TestEnvironment {
  readonly service = new BugsnagService();
  readonly sentEvents: Event[] = [];
  deliveryError: Error | null = null;
  private readonly client: Client;

  constructor({ maxEvents, deliveryDelayMs }: { maxEvents?: number; deliveryDelayMs?: number } = {}) {
    this.client = Bugsnag.createClient({
      apiKey: '0123456789abcdef0123456789abcdef',
      autoDetectErrors: false,
      autoTrackSessions: false,
      enabledBreadcrumbTypes: [],
      // Otherwise Bugsnag permanently wraps the browser's timers, which affects fakeAsync in later specs
      trackInlineScripts: false,
      logger: null,
      maxEvents
    });
    // Delivery is internal to Bugsnag, so is not in its type definitions
    (this.client as any)._setDelivery(() => ({
      sendEvent: (payload: { events: Event[] }, cb: (err: Error | null) => void) => {
        this.sentEvents.push(...payload.events);
        if (deliveryDelayMs == null) cb(this.deliveryError);
        else setTimeout(() => cb(this.deliveryError), deliveryDelayMs);
      },
      sendSession: (_payload: unknown, cb: (err: Error | null) => void) => cb(null)
    }));
    spyOn(Bugsnag, 'isStarted').and.returnValue(true);
    spyOn(Bugsnag, 'notify').and.callFake((...args: Parameters<Client['notify']>) => this.client.notify(...args));
  }
}
