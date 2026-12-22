import { fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { HubConnection, HubConnectionState } from '@microsoft/signalr';
import { BehaviorSubject, Observable, Subscription } from 'rxjs';
import { anything, instance, mock, resetCalls, verify } from 'ts-mockito';
import { AuthService } from 'xforge-common/auth.service';
import { ErrorReportingService } from 'xforge-common/error-reporting.service';
import { OnlineStatusService } from 'xforge-common/online-status.service';
import {
  CONNECTION_CHECK_INTERVAL_MS,
  CONNECTION_IDLE_TIMEOUT_MS,
  NotificationServiceBase
} from './notification-service-base';

const mockedErrorReportingService = mock(ErrorReportingService);

class FakeConnection {
  state: HubConnectionState = HubConnectionState.Disconnected;
  connectionId: string | null = null;
  startCount = 0;
  stopCount = 0;
  readonly invoked: string[] = [];
  holdStops = false;
  /** If set, starting the connection fails with this error, as when the hub cannot be reached. */
  startError?: Error;
  /** If set, subscribing to a project fails with this error. */
  invokeError?: Error;
  private stopResolvers: (() => void)[] = [];
  private readonly handlers = new Map<string, Set<(...args: any[]) => void>>();
  readonly reconnectedCallbacks: (() => void)[] = [];

  async start(): Promise<void> {
    this.startCount++;
    // A failed start leaves the connection disconnected
    if (this.startError != null) throw this.startError;
    this.state = HubConnectionState.Connected;
    this.connectionId = `connection${this.startCount}`;
  }

  async stop(): Promise<void> {
    this.stopCount++;
    this.state = HubConnectionState.Disconnecting;
    if (this.holdStops) {
      await new Promise<void>(resolve => this.stopResolvers.push(resolve));
    }
    this.state = HubConnectionState.Disconnected;
  }

  finishStops(): void {
    this.stopResolvers.forEach(resolve => resolve());
    this.stopResolvers = [];
  }

  async invoke(method: string, ...args: string[]): Promise<void> {
    if (this.invokeError != null) throw this.invokeError;
    this.invoked.push(`${method}:${args.join(',')}`);
  }

  on(methodName: string, handler: (...args: any[]) => void): void {
    if (!this.handlers.has(methodName)) this.handlers.set(methodName, new Set());
    this.handlers.get(methodName)!.add(handler);
  }

  off(methodName: string, handler: (...args: any[]) => void): void {
    this.handlers.get(methodName)?.delete(handler);
  }

  onreconnected(callback: () => void): void {
    this.reconnectedCallbacks.push(callback);
  }

  /** Simulates SignalR's automatic reconnection succeeding, which always results in a new connection identifier. */
  reconnect(connectionId: string): void {
    this.state = HubConnectionState.Connected;
    this.connectionId = connectionId;
    this.reconnectedCallbacks.forEach(callback => callback());
  }

  /** Simulates the server sending a notification. */
  receive(methodName: string, ...args: any[]): void {
    this.handlers.get(methodName)?.forEach(handler => handler(...args));
  }

  handlerCount(methodName: string): number {
    return this.handlers.get(methodName)?.size ?? 0;
  }
}

class TestNotificationService extends NotificationServiceBase {
  readonly fakeConnection = new FakeConnection();

  constructor(onlineService: OnlineStatusService) {
    super(instance(mock(AuthService)), onlineService, instance(mockedErrorReportingService));
    this.connection = this.fakeConnection as unknown as HubConnection;
  }

  testNotifications$(projectId: string): Observable<string> {
    return this.projectNotifications$('notifyTest', projectId);
  }
}

describe('NotificationServiceBase', () => {
  let online$: BehaviorSubject<boolean>;
  let service: TestNotificationService;
  let connection: FakeConnection;

  beforeEach(() => {
    online$ = new BehaviorSubject<boolean>(true);
    const onlineService = {
      onlineStatus$: online$.asObservable(),
      get isOnline(): boolean {
        return online$.value;
      },
      get isBrowserOnline(): boolean {
        return online$.value;
      }
    } as OnlineStatusService;
    service = new TestNotificationService(onlineService);
    connection = service.fakeConnection;
    resetCalls(mockedErrorReportingService);
    spyOn(console, 'warn');
  });

  it('starts the connection once for multiple subscribers', fakeAsync(() => {
    const subscription1 = service.testNotifications$('project01').subscribe();
    const subscription2 = service.testNotifications$('project02').subscribe();
    flushMicrotasks();

    expect(connection.startCount).toBe(1);
    expect(connection.invoked).toEqual(['subscribeToProject:project01', 'subscribeToProject:project02']);
    subscription1.unsubscribe();
    subscription2.unsubscribe();
    tick(CONNECTION_IDLE_TIMEOUT_MS);
  }));

  it('only emits notifications for the subscribed project', fakeAsync(() => {
    const received: string[] = [];
    const subscription = service.testNotifications$('project01').subscribe(state => received.push(state));
    flushMicrotasks();

    connection.receive('notifyTest', 'project02', 'other project state');
    connection.receive('notifyTest', 'project01', 'state');
    expect(received).toEqual(['state']);
    subscription.unsubscribe();
    tick(CONNECTION_IDLE_TIMEOUT_MS);
  }));

  it('removes the handler when unsubscribed', fakeAsync(() => {
    const subscription = service.testNotifications$('project01').subscribe();
    flushMicrotasks();
    expect(connection.handlerCount('notifyTest')).toBe(1);

    subscription.unsubscribe();
    expect(connection.handlerCount('notifyTest')).toBe(0);
    tick(CONNECTION_IDLE_TIMEOUT_MS);
  }));

  it('stops the connection after the last subscriber unsubscribes', fakeAsync(() => {
    const subscription1 = service.testNotifications$('project01').subscribe();
    const subscription2 = service.testNotifications$('project01').subscribe();
    flushMicrotasks();

    subscription1.unsubscribe();
    tick(CONNECTION_IDLE_TIMEOUT_MS);
    expect(connection.stopCount).toBe(0);

    subscription2.unsubscribe();
    tick(CONNECTION_IDLE_TIMEOUT_MS - 1);
    expect(connection.stopCount).toBe(0);
    tick(1);
    expect(connection.stopCount).toBe(1);
  }));

  it('keeps the connection open if another subscriber subscribes soon after the last one unsubscribes', fakeAsync(() => {
    service.testNotifications$('project01').subscribe().unsubscribe();
    flushMicrotasks();
    const subscription: Subscription = service.testNotifications$('project02').subscribe();
    tick(CONNECTION_IDLE_TIMEOUT_MS);

    expect(connection.startCount).toBe(1);
    expect(connection.stopCount).toBe(0);
    subscription.unsubscribe();
    tick(CONNECTION_IDLE_TIMEOUT_MS);
  }));

  it('restarts the connection when subscribed while a stop is in progress', fakeAsync(() => {
    service.testNotifications$('project01').subscribe().unsubscribe();
    flushMicrotasks();
    connection.holdStops = true;
    tick(CONNECTION_IDLE_TIMEOUT_MS);
    expect(connection.state).toBe(HubConnectionState.Disconnecting);

    const subscription = service.testNotifications$('project01').subscribe();
    flushMicrotasks();
    expect(connection.startCount).toBe(1);

    connection.finishStops();
    flushMicrotasks();
    expect(connection.startCount).toBe(2);
    expect(connection.state).toBe(HubConnectionState.Connected);
    subscription.unsubscribe();
    tick(CONNECTION_IDLE_TIMEOUT_MS);
  }));

  it('restarts a closed connection and subscribes every subscriber again', fakeAsync(() => {
    const subscription1 = service.testNotifications$('project01').subscribe();
    const subscription2 = service.testNotifications$('project02').subscribe();
    flushMicrotasks();
    // Automatic reconnection can give up, leaving the connection closed while the app is still online
    connection.state = HubConnectionState.Disconnected;

    tick(CONNECTION_CHECK_INTERVAL_MS);
    expect(connection.startCount).toBe(2);
    expect(connection.invoked).toEqual([
      'subscribeToProject:project01',
      'subscribeToProject:project02',
      'subscribeToProject:project01',
      'subscribeToProject:project02'
    ]);
    subscription1.unsubscribe();
    subscription2.unsubscribe();
    tick(CONNECTION_IDLE_TIMEOUT_MS);
  }));

  it('subscribes again as soon as SignalR reconnects', fakeAsync(() => {
    const subscription = service.testNotifications$('project01').subscribe();
    flushMicrotasks();
    // The server does not carry subscriptions over to the new connection
    connection.reconnect('reconnected');
    flushMicrotasks();

    expect(connection.startCount).toBe(1);
    expect(connection.invoked).toEqual(['subscribeToProject:project01', 'subscribeToProject:project01']);

    // The next check finds the same connection, so there is nothing more to do
    tick(CONNECTION_CHECK_INTERVAL_MS);
    expect(connection.invoked.length).toBe(2);
    subscription.unsubscribe();
    tick(CONNECTION_IDLE_TIMEOUT_MS);
  }));

  it('listens for SignalR reconnecting only once, however often the connection is stopped and started', fakeAsync(() => {
    service.testNotifications$('project01').subscribe().unsubscribe();
    tick(CONNECTION_IDLE_TIMEOUT_MS);
    const subscription = service.testNotifications$('project01').subscribe();
    flushMicrotasks();
    expect(connection.startCount).toBe(2);
    expect(connection.invoked).toEqual(['subscribeToProject:project01']);
    expect(connection.reconnectedCallbacks.length).toBe(1);

    connection.reconnect('reconnected');
    flushMicrotasks();
    expect(connection.invoked).toEqual(['subscribeToProject:project01', 'subscribeToProject:project01']);
    subscription.unsubscribe();
    tick(CONNECTION_IDLE_TIMEOUT_MS);
  }));

  it('restarts the connection and subscribes again when the app comes back online', fakeAsync(() => {
    const subscription = service.testNotifications$('project01').subscribe();
    flushMicrotasks();

    online$.next(false);
    connection.state = HubConnectionState.Disconnected;
    online$.next(true);
    flushMicrotasks();

    expect(connection.startCount).toBe(2);
    expect(connection.invoked).toEqual(['subscribeToProject:project01', 'subscribeToProject:project01']);
    subscription.unsubscribe();
    tick(CONNECTION_IDLE_TIMEOUT_MS);
  }));

  it('waits until online to start the connection', fakeAsync(() => {
    online$.next(false);
    const subscription = service.testNotifications$('project01').subscribe();
    flushMicrotasks();
    expect(connection.startCount).toBe(0);

    online$.next(true);
    flushMicrotasks();
    expect(connection.startCount).toBe(1);
    expect(connection.invoked).toEqual(['subscribeToProject:project01']);
    subscription.unsubscribe();
    tick(CONNECTION_IDLE_TIMEOUT_MS);
  }));

  it('resolves whenListening once subscribed to the project', fakeAsync(() => {
    const subscription = service.testNotifications$('project01').subscribe();
    let listening = false;
    void service.whenListening('project01').then(() => (listening = true));
    flushMicrotasks();

    expect(listening).toBe(true);
    expect(connection.state).toBe(HubConnectionState.Connected);
    subscription.unsubscribe();
    tick(CONNECTION_IDLE_TIMEOUT_MS);
  }));

  it('resolves whenListening immediately when offline', fakeAsync(() => {
    online$.next(false);
    let listening = false;
    void service.whenListening('project01').then(() => (listening = true));
    flushMicrotasks();

    expect(listening).toBe(true);
    expect(connection.startCount).toBe(0);
  }));

  it('does not error when the connection cannot be started', fakeAsync(() => {
    connection.startError = new Error(
      "Failed to complete negotiation with the server: Error: Gateway Timeout: Status code '504'"
    );
    let errored = false;
    const subscription = service.testNotifications$('project01').subscribe({ error: () => (errored = true) });
    let listening = false;
    void service.whenListening('project01').then(() => (listening = true));
    flushMicrotasks();

    expect(errored).toBe(false);
    expect(listening).toBe(true);
    expect(console.warn).toHaveBeenCalled();
    // Subscribing to the project is skipped, as the connection was not started
    expect(connection.invoked).toEqual([]);
    subscription.unsubscribe();
    tick(CONNECTION_IDLE_TIMEOUT_MS);
  }));

  it('tries to connect again periodically after a failed start, then subscribes every subscriber', fakeAsync(() => {
    connection.startError = new Error('Unable to connect to the server with any of the available transports.');
    const subscription1 = service.testNotifications$('project01').subscribe();
    const subscription2 = service.testNotifications$('project02').subscribe();
    flushMicrotasks();
    expect(connection.startCount).toBe(1);

    tick(CONNECTION_CHECK_INTERVAL_MS);
    expect(connection.startCount).toBe(2);
    expect(connection.invoked).toEqual([]);

    connection.startError = undefined;
    tick(CONNECTION_CHECK_INTERVAL_MS);
    expect(connection.startCount).toBe(3);
    expect(connection.invoked).toEqual(['subscribeToProject:project01', 'subscribeToProject:project02']);

    // Once connected, there is nothing more to do
    tick(CONNECTION_CHECK_INTERVAL_MS * 2);
    expect(connection.startCount).toBe(3);
    expect(connection.invoked.length).toBe(2);
    subscription1.unsubscribe();
    subscription2.unsubscribe();
    tick(CONNECTION_IDLE_TIMEOUT_MS);
  }));

  it('stops trying to connect once there are no subscribers', fakeAsync(() => {
    connection.startError = new Error('Unable to connect to the server with any of the available transports.');
    const subscription = service.testNotifications$('project01').subscribe();
    flushMicrotasks();
    subscription.unsubscribe();
    tick(CONNECTION_IDLE_TIMEOUT_MS);

    tick(CONNECTION_CHECK_INTERVAL_MS * 2);
    expect(connection.startCount).toBe(1);
  }));

  it('does not start or subscribe while SignalR is reconnecting', fakeAsync(() => {
    connection.state = HubConnectionState.Reconnecting;
    const subscription = service.testNotifications$('project01').subscribe();
    flushMicrotasks();

    expect(connection.startCount).toBe(0);
    expect(connection.invoked).toEqual([]);

    // Subscribes once SignalR has reconnected
    connection.reconnect('reconnected');
    flushMicrotasks();
    expect(connection.startCount).toBe(0);
    expect(connection.invoked).toEqual(['subscribeToProject:project01']);
    subscription.unsubscribe();
    tick(CONNECTION_IDLE_TIMEOUT_MS);
  }));

  it('does not error or report when the connection closes while subscribing', fakeAsync(() => {
    connection.invokeError = new Error('Invocation canceled due to the underlying connection being closed.');
    let errored = false;
    const subscription = service.testNotifications$('project01').subscribe({ error: () => (errored = true) });
    flushMicrotasks();

    expect(errored).toBe(false);
    expect(console.warn).toHaveBeenCalled();
    verify(mockedErrorReportingService.silentError(anything(), anything())).never();
    subscription.unsubscribe();
    tick(CONNECTION_IDLE_TIMEOUT_MS);
  }));

  it('silently reports when the server rejects the subscription', fakeAsync(() => {
    connection.invokeError = new Error("An unexpected error occurred invoking 'subscribeToProject' on the server.");
    const subscription = service.testNotifications$('project01').subscribe();
    flushMicrotasks();
    verify(mockedErrorReportingService.silentError(anything(), anything())).once();
    // Asking again would be rejected the same way, so it is not retried
    tick(CONNECTION_CHECK_INTERVAL_MS);
    verify(mockedErrorReportingService.silentError(anything(), anything())).once();
    subscription.unsubscribe();
    tick(CONNECTION_IDLE_TIMEOUT_MS);
  }));
});
