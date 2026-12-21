import { HubConnection, HubConnectionState, IHttpConnectionOptions } from '@microsoft/signalr';
import {
  concat,
  distinctUntilChanged,
  exhaustMap,
  filter,
  finalize,
  firstValueFrom,
  from,
  map,
  merge,
  Observable,
  of,
  ReplaySubject,
  share,
  skip,
  Subject,
  switchMap,
  takeWhile,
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

/** How often a subscriber that could not be subscribed to its project's notifications tries again. */
export const CONNECTION_RETRY_INTERVAL_MS = 15000;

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
  /** Emits each time the connection has been started. */
  private readonly connectionStarted$ = new Subject<void>();
  /** The subscribeToProject invocations in progress, by project identifier. */
  private readonly pendingProjectSubscriptions = new Map<string, Promise<boolean>>();

  /**
   * Emits when subscribed if the app is online, and again whenever the app comes back online.
   * Once there are no subscribers left, the connection is stopped.
   */
  private readonly online$: Observable<boolean> = this.onlineService.onlineStatus$.pipe(
    distinctUntilChanged(),
    filter(isOnline => isOnline),
    finalize(() => this.stopConnection()),
    // Replay so that subscribers who subscribe after the app came online are told that it is online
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
   * Resolves once notifications for the project will be received. Call this before starting an operation that sends
   * notifications, so that none are missed. Subscribe to the notifications first, so that the connection stays open.
   *
   * @param projectId The project identifier.
   * @returns false if the connection could not be made, so features waiting on a notification to finish must not rely
   * on it.
   */
  async whenListening(projectId: string): Promise<boolean> {
    // When offline, the connection will not start until the app is back online, so do not wait for it
    if (!this.appOnline) return true;
    return await firstValueFrom(this.subscribeToProject$(projectId));
  }

  /**
   * Emits each time the app comes back online and the project has been subscribed to again. Notifications sent while
   * the app was offline are not replayed, so use this to refresh any state that could have changed in the meantime.
   * The connection is kept open while there are subscribers.
   */
  reconnected$(projectId: string): Observable<void> {
    // The first emission is for the initial subscription, rather than for coming back online
    return this.subscribeToProject$(projectId).pipe(
      skip(1),
      map(() => undefined)
    );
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
   * Starts the connection if needed, and subscribes to the project's notifications. This is repeated whenever the app
   * comes back online. Emits each time the project has been subscribed to, with whether notifications will be received.
   * If the connection could not be made, false is emitted, then true once a later attempt succeeds.
   */
  private subscribeToProject$(projectId: string): Observable<boolean> {
    return this.online$.pipe(
      switchMap(() =>
        from(this.startAndSubscribe(projectId)).pipe(
          switchMap(subscribed =>
            this.shouldRetry(subscribed) ? concat(of(false), this.retrySubscribeToProject$(projectId)) : of(subscribed)
          )
        )
      )
    );
  }

  /**
   * Tries again to subscribe to the project's notifications, periodically and whenever another subscriber starts the
   * connection, until it succeeds. Emits true once subscribed.
   */
  private retrySubscribeToProject$(projectId: string): Observable<boolean> {
    return merge(this.connectionStarted$, timer(CONNECTION_RETRY_INTERVAL_MS, CONNECTION_RETRY_INTERVAL_MS)).pipe(
      exhaustMap(() => from(this.startAndSubscribe(projectId))),
      takeWhile(subscribed => this.shouldRetry(subscribed), true),
      filter(subscribed => subscribed)
    );
  }

  /**
   * Whether to try subscribing again. Only connection problems are retried: if the server rejected the subscription,
   * trying again would fail the same way.
   */
  private shouldRetry(subscribed: boolean): boolean {
    return !subscribed && this.connection.state !== HubConnectionState.Connected;
  }

  private async startAndSubscribe(projectId: string): Promise<boolean> {
    await this.startConnection();
    return await this.subscribeToProject(projectId);
  }

  private async startConnection(): Promise<void> {
    // The connection cannot be started again until it has finished stopping
    await this.stopPromise;
    // Only start the connection if we are disconnected. If already connected or connecting, we do not need to
    // restart the connection
    if (this.connection.state === HubConnectionState.Disconnected) {
      this.startPromise = this.connection.start();
      // Subscribers whose earlier attempt failed can now subscribe to their projects
      void this.startPromise.then(
        () => this.connectionStarted$.next(),
        () => {}
      );
    }
    try {
      await this.startPromise;
    } catch (err) {
      // SignalR only provides live progress updates, so a failure to connect (a dropped or flaky network, or a
      // firewall, proxy or VPN blocking the connection) must not interrupt the user. The features using it carry on
      // without live updates, and the connection is attempted again later.
      console.warn('Unable to connect to the SignalR notification hub', err);
    }
  }

  private stopConnection(): void {
    this.stopPromise = this.connection.stop();
  }

  /**
   * Subscribes to the notifications for a project.
   *
   * @param projectId The project identifier.
   * @returns true if notifications for the project will be received.
   */
  private subscribeToProject(projectId: string): Promise<boolean> {
    // The notifications, whenListening() and reconnected$() for a project each subscribe to it at about the same time.
    // Share the invocation in progress, so that the server is asked once and a rejection is only reported once.
    let pending: Promise<boolean> | undefined = this.pendingProjectSubscriptions.get(projectId);
    if (pending == null) {
      pending = this.invokeSubscribeToProject(projectId).finally(() =>
        this.pendingProjectSubscriptions.delete(projectId)
      );
      this.pendingProjectSubscriptions.set(projectId, pending);
    }
    return pending;
  }

  private async invokeSubscribeToProject(projectId: string): Promise<boolean> {
    if (this.connection.state !== HubConnectionState.Connected) {
      // If not connected (including while SignalR is reconnecting), skip the invocation
      return false;
    }

    try {
      await this.connection.invoke('subscribeToProject', projectId);
      return true;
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
      return false;
    }
  }
}
