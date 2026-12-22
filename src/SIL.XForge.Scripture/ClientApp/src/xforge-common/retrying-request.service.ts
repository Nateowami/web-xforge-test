import { DestroyRef, Inject, Injectable } from '@angular/core';
import { defer, firstValueFrom, from, Observable, Subject, throwError, timer } from 'rxjs';
import { filter, retry, switchMap, take } from 'rxjs/operators';
import { CONSOLE, ConsoleInterface } from './browser-globals';
import { CommandErrorCode, CommandService, isNetworkError } from './command.service';
import { OnlineStatusService } from './online-status.service';
import { quietTakeUntilDestroyed } from './util/rxjs-util';

export interface JsonRpcInvocable {
  onlineInvoke<T>(url: string, method: string, params: any): Promise<T | undefined>;
}

export interface FetchOptions {
  url: string;
  method: string;
  params: any;
}

@Injectable({
  providedIn: 'root'
})
export class RetryingRequestService {
  constructor(
    private readonly onlineStatusService: OnlineStatusService,
    private readonly commandService: CommandService,
    @Inject(CONSOLE) private readonly console: ConsoleInterface
  ) {}

  /**
   * Creates a RetryingRequest.
   * @param fetchOptions The url, method, and params for the request.
   * @param cancel$ An Observable that should fire when the request is no longer needed, such as when the component that
   * sent the request is being destroyed.
   */
  invoke<T>(fetchOptions: FetchOptions, cancel$: Subject<void>): RetryingRequest<T> {
    return new RetryingRequest<T>(
      this.commandService,
      this.onlineStatusService.onlineStatus$,
      cancel$,
      fetchOptions,
      this.console
    );
  }
}

/**
 * Utility class for repeating a request until it is successful. Upon creating the RetryingRequest, if the user is
 * detected to be online, the request is immediately sent.
 */
export class RetryingRequest<T> {
  /**
   * Promise that will resolve with the result of the request, or reject if an error was returned by the server.
   * Does not throw on network errors.
   */
  promiseForResult: Promise<T | undefined>;
  /**
   * Result of the request. This will be undefined until the request has completed. If the network request is successful
   * but the server responds with an error, this will remain undefined.
   */
  result?: T;
  /**
   * The server's error response. This is initially undefined. If the network request is successful and the server
   * responds with an error, this will be set to that error.
   */
  error?: any;
  /**
   * The number of times the network request has failed. This is useful for indicating to the user how many network
   * attempts have been made.
   */
  failedAttempts = 0;
  /**
   * The status of the request. Possible values are:
   * offline: Requests are not being attempted because the user is believed to not have a working network connection.
   * trying: Requests are being actively made. As long as the user has a network connection and until a response is
   * successful the status will remain trying.
   * complete: The request has succeeded and is no longer being attempted. This does not indicate that the server's
   * response did not contain an error, only that a request was successfully made.
   * canceled: The request was canceled because the cancel Observable fired.
   */
  status: 'offline' | 'trying' | 'complete' | 'canceled' = 'trying';
  private canceled = false;
  static readonly retryMs = 3000;

  constructor(
    private readonly rpcService: JsonRpcInvocable,
    private readonly online$: Observable<boolean>,
    private readonly cancel$: Subject<void>,
    fetchOptions: FetchOptions,
    @Inject(CONSOLE) private readonly console: ConsoleInterface
  ) {
    this.cancel$.pipe(take(1)).subscribe(() => {
      this.canceled = true;
      this.status = 'canceled';
    });
    this.promiseForResult = this.invoke(fetchOptions);
  }

  private async invoke(options: FetchOptions): Promise<T | undefined> {
    while (!this.canceled && this.status !== 'complete') {
      const online = await firstValueFrom(this.online$);
      if (online !== true) {
        this.status = 'offline';
        await this.uponOnline();
      } else {
        this.status = 'trying';

        try {
          const result = await this.rpcService.onlineInvoke<T>(options.url, options.method, options.params);
          this.result = result;
          this.status = 'complete';
          return this.result;
        } catch (e) {
          if (!this.isNetworkError(e)) {
            this.error = e;
            this.status = 'complete';
            throw this.error;
          }
          this.console.error(e);
          this.failedAttempts++;
          await new Promise(resolve => setTimeout(resolve, RetryingRequest.retryMs));
        }
      }
    }
    return undefined;
  }

  private async uponOnline(): Promise<void> {
    await firstValueFrom(this.online$.pipe(filter(isOnline => isOnline)));
  }

  private isNetworkError(error: unknown): boolean {
    return typeof error === 'object' && error?.['code'] === CommandErrorCode.Other;
  }
}

/** How many times retryWhileDisconnected() retries before it gives up and rejects. */
export const MAX_DISCONNECTED_RETRIES = 10;

/** Whether an operation failed because the server could not be reached, rather than because of the operation itself. */
async function isConnectionLost(error: unknown, onlineStatusService: OnlineStatusService): Promise<boolean> {
  if (!onlineStatusService.isOnline) return true;
  // A request can fail before the app notices it is offline. The service worker reports that as a 504, but so does a
  // proxy when the server is too slow to respond, so ping the server to tell them apart.
  return isNetworkError(error) && !(await onlineStatusService.checkOnline());
}

/**
 * Runs an online-only operation, retrying it if it fails for lack of a connection. Use this rather than RetryingRequest
 * when the operation is more than a single RPC, such as a call to a service that caches or combines requests.
 *
 * Each retry waits RetryingRequest.retryMs and then until the app is online. Time spent offline is not limited, but the
 * number of retries is, so that an unreachable server the app never regards as "offline" ends in an error.
 *
 * @returns A promise for the operation's result. It rejects with the operation's error if that was not caused by a lost
 * connection, or if the retries run out. It never settles if destroyRef is destroyed first.
 */
export function retryWhileDisconnected<T>(
  operation: () => Promise<T>,
  onlineStatusService: OnlineStatusService,
  destroyRef: DestroyRef
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    defer(operation)
      .pipe(
        retry({
          count: MAX_DISCONNECTED_RETRIES,
          delay: (error: unknown) =>
            from(isConnectionLost(error, onlineStatusService)).pipe(
              switchMap(connectionLost => (connectionLost ? timer(RetryingRequest.retryMs) : throwError(() => error))),
              switchMap(() => onlineStatusService.onlineStatus$),
              filter(isOnline => isOnline),
              take(1)
            )
        }),
        quietTakeUntilDestroyed(destroyRef, { logWarnings: false })
      )
      .subscribe({ next: resolve, error: reject });
  });
}
