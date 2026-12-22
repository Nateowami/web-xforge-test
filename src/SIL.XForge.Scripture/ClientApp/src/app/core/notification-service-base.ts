import { HubConnection, HubConnectionState, IHttpConnectionOptions } from '@microsoft/signalr';
import {
  distinctUntilChanged,
  EMPTY,
  exhaustMap,
  finalize,
  firstValueFrom,
  interval,
  merge,
  Observable,
  ReplaySubject,
  share,
  startWith,
  switchMap,
  timer
} from 'rxjs';
import { AuthService } from 'xforge-common/auth.service';
import { ErrorReportingService } from 'xforge-common/error-reporting.service';
import { OnlineStatusService } from 'xforge-common/online-status.service';

/**
 * How long the connection stays open after the last subscriber unsubscribes. This avoids stopping and restarting the
 * connection when one component is destroyed and another that also needs notifications is created straight after.
 */
export const CONNECTION_IDLE_TIMEOUT_MS = 1000;

/** How often to check that the connection is up, and try to start it again if it is not. */
export const CONNECTION_CHECK_INTERVAL_MS = 15000;

/**
 * The base class containing functionality for SignalR notification hubs.
 *
 * The connection is started when the first subscriber subscribes to a project's notifications, and stopped once there
 * are no subscribers left.
 *
 * NOTE: You will need to build the connection in your constructor.
 */
export abstract class NotificationServiceBase {
  protected connection!: HubConnection;
  protected options: IHttpConnectionOptions = {
    accessTokenFactory: async () => (await this.authService.getAccessToken()) ?? ''
  };
  private startPromise: Promise<void> = Promise.resolve();
  private stopPromise: Promise<void> = Promise.resolve();

  /**
   * Emits when SignalR's automatic reconnection succeeds. SignalR has no way to remove this handler from the connection,
   * so it is added once and shared from then on.
   */
  private readonly reconnected$: Observable<void> = new Observable<void>(subscriber =>
    this.connection.onreconnected(() => subscriber.next())
  ).pipe(share({ resetOnRefCountZero: false }));

  /**
   * Keeps the connection open while the app is online and there are subscribers. Emits the connection's identifier each
   * time there is a new connection, or null if it is not connected, and again whenever the app comes back online.
   * Once there are no subscribers left, the connection is stopped.
   */
  private readonly connectionId$: Observable<string | null> = this.onlineService.onlineStatus$.pipe(
    distinctUntilChanged(),
    switchMap(isOnline =>
      isOnline
        ? merge(interval(CONNECTION_CHECK_INTERVAL_MS), this.reconnected$).pipe(
            startWith(undefined),
            exhaustMap(() => this.startConnection()),
            distinctUntilChanged()
          )
        : EMPTY
    ),
    finalize(() => this.stopConnection()),
    // Replay so that subscribers who subscribe after the connection was started are told about it
    share({ connector: () => new ReplaySubject(1), resetOnRefCountZero: () => timer(CONNECTION_IDLE_TIMEOUT_MS) })
  );

  constructor(
    private authService: AuthService,
    private readonly onlineService: OnlineStatusService,
    private readonly errorReportingService: ErrorReportingService
  ) {}

  get appOnline(): boolean {
    return this.onlineService.isOnline && this.onlineService.isBrowserOnline;
  }

  /**
   * Resolves once notifications for the project will be received, or it is known that they are not available. Call this
   * before starting an operation that sends notifications, so that none are missed. Subscribe to the notifications
   * first, so that the connection stays open.
   */
  async whenListening(projectId: string): Promise<void> {
    // When offline, the connection will not start until the app is back online, so do not wait for it
    if (!this.appOnline) return;
    await firstValueFrom(this.subscribeToProject$(projectId));
  }

  /**
   * Emits the state sent with each notification of the specified type for the project.
   * The connection is kept open while there are subscribers.
   */
  protected projectNotifications$<T>(methodName: string, projectId: string): Observable<T> {
    return new Observable<T>(subscriber => {
      const handler = (notifiedProjectId: string, state: T): void => {
        // The connection is shared, so it receives notifications for every project that any subscriber is listening to
        if (notifiedProjectId === projectId) subscriber.next(state);
      };
      this.connection.on(methodName, handler);
      const subscription = this.subscribeToProject$(projectId).subscribe({ error: err => subscriber.error(err) });
      return () => {
        this.connection.off(methodName, handler);
        subscription.unsubscribe();
      };
    });
  }

  /**
   * Starts the connection if needed, and subscribes to the project's notifications. This is repeated for each new
   * connection, as the server only remembers subscriptions for the connection they were made on. Emits after each
   * attempt, whether or not it succeeded.
   */
  private subscribeToProject$(projectId: string): Observable<void> {
    return this.connectionId$.pipe(switchMap(() => this.subscribeToProject(projectId)));
  }

  /** Starts the connection if needed. Returns its identifier, or null if it is not connected. */
  private async startConnection(): Promise<string | null> {
    // The connection cannot be started again until it has finished stopping
    await this.stopPromise;
    // Only start the connection if we are disconnected. If already connected or connecting, we do not need to
    // restart the connection
    if (this.connection.state === HubConnectionState.Disconnected) {
      this.startPromise = this.connection.start();
    }
    try {
      await this.startPromise;
    } catch (err) {
      // SignalR only provides live progress updates, so a failure to connect (a dropped or flaky network, or a
      // firewall, proxy or VPN blocking the connection) must not interrupt the user. The features using it carry on
      // without live updates, and the connection is attempted again later.
      console.warn('Unable to connect to the SignalR notification hub', err);
    }
    return this.connection.state === HubConnectionState.Connected ? this.connection.connectionId : null;
  }

  private stopConnection(): void {
    this.stopPromise = this.connection.stop();
  }

  private async subscribeToProject(projectId: string): Promise<void> {
    if (this.connection.state !== HubConnectionState.Connected) {
      // If not connected (including while SignalR is reconnecting), skip the invocation
      return;
    }

    try {
      await this.connection.invoke('subscribeToProject', projectId);
    } catch (err: any) {
      if (
        this.connection.state !== HubConnectionState.Connected ||
        err?.message === "Cannot send data if the connection is not in the 'Connected' State." ||
        err?.message?.includes('Invocation canceled due to the underlying connection being closed')
      ) {
        // As with startConnection(), the connection closing only means there will be no live updates
        console.warn('Unable to subscribe to SignalR notifications for the project', err);
      } else {
        // The server rejected the subscription, which is a bug rather than a connectivity problem
        this.errorReportingService.silentError(
          'Unable to subscribe to SignalR notifications for the project',
          ErrorReportingService.normalizeError(err)
        );
      }
    }
  }
}
