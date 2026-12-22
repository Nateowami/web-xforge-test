import { DestroyRef } from '@angular/core';
import { fakeAsync, tick } from '@angular/core/testing';
import { BehaviorSubject, Observable, of, Subject, throwError } from 'rxjs';
import { instance, mock, when } from 'ts-mockito';
import { CommandError, CommandErrorCode } from './command.service';
import { OnlineStatusService } from './online-status.service';
import { MAX_DISCONNECTED_RETRIES, RetryingRequest, retryWhileDisconnected } from './retrying-request.service';
import { TestingRetryingRequestService } from './testing-retrying-request.service';

const TEST_NETWORK_ERROR = new Error('Test network error');
TEST_NETWORK_ERROR['code'] = CommandErrorCode.Other;

const TEST_NON_NETWORK_ERROR = new Error('Test non-network error');

const RETRY_DELAY = RetryingRequest.retryMs;
const NEGLIGIBLE_AMOUNT_OF_TIME = 10;

describe('RetryingRequest', () => {
  it('makes requests', async () => {
    const request = TestingRetryingRequestService.createRequest(of('response'));

    expect(request.result).toBeUndefined();
    expect(request.error).toBeUndefined();
    expect(request.status).toBe('trying');
    expect(request.failedAttempts).toBe(0);

    expect(await request.promiseForResult).toBe('response');
    expect(request.result).toBe('response');
    expect(request.error).toBeUndefined();
    expect(request.status).toBe('complete');
    expect(request.failedAttempts).toBe(0);
  });

  it('waits for the user to be online before sending requests', fakeAsync(() => {
    const online$ = new BehaviorSubject(false);
    const request = TestingRetryingRequestService.createRequest(of('response'), online$);

    tick();
    expect(request.result).toBeUndefined();
    expect(request.error).toBeUndefined();
    expect(request.status).toBe('offline');
    expect(request.failedAttempts).toBe(0);

    online$.next(true);
    tick();

    expect(request.result).toBe('response');
    expect(request.error).toBeUndefined();
    expect(request.status).toBe('complete');
    expect(request.failedAttempts).toBe(0);
  }));

  it('catches network errors and retries but stops trying when the user is offline', fakeAsync(() => {
    let networkErrors = true;
    const online$ = new BehaviorSubject(true);
    const observable = new Observable(subscriber => {
      if (networkErrors) {
        subscriber.error(TEST_NETWORK_ERROR);
      } else {
        subscriber.next('response');
        subscriber.complete();
      }
    });
    const request = TestingRetryingRequestService.createRequest(observable, online$);

    tick();
    expect(request.failedAttempts).toBe(1);
    expect(request.status).toBe('trying');
    expect(request.result).toBeUndefined();

    tick(RETRY_DELAY + NEGLIGIBLE_AMOUNT_OF_TIME);
    expect(request.failedAttempts).toBe(2);
    expect(request.status).toBe('trying');
    expect(request.result).toBeUndefined();

    online$.next(false);
    tick(RETRY_DELAY + NEGLIGIBLE_AMOUNT_OF_TIME);
    expect(request.failedAttempts).toBe(2);
    expect(request.status).toBe('offline');
    expect(request.result).toBeUndefined();

    networkErrors = false;
    online$.next(true);
    tick(RETRY_DELAY + NEGLIGIBLE_AMOUNT_OF_TIME);
    expect(request.failedAttempts).toBe(2);
    expect(request.status).toBe('complete');
    expect(request.result).toBe('response');
  }));

  it('handles non-network errors', fakeAsync(() => {
    const online$ = new BehaviorSubject(true);
    const request = TestingRetryingRequestService.createRequest(
      throwError(() => TEST_NON_NETWORK_ERROR),
      online$
    );

    let rejectedWithError: any;
    request.promiseForResult.catch(error => (rejectedWithError = error));

    tick();
    expect(request.failedAttempts).toBe(0);
    expect(request.status).toBe('complete');
    expect(request.result).toBeUndefined();
    expect(request.error).toEqual(TEST_NON_NETWORK_ERROR);
    expect(rejectedWithError).toEqual(TEST_NON_NETWORK_ERROR);
  }));

  it('allows canceling the request', fakeAsync(() => {
    const online$ = new BehaviorSubject(true);
    const cancel$ = new Subject<void>();
    const request = TestingRetryingRequestService.createRequest(
      throwError(() => TEST_NETWORK_ERROR),
      online$,
      cancel$
    );

    let rejectedWithError: any;
    request.promiseForResult.catch(error => (rejectedWithError = error));

    tick();
    expect(request.failedAttempts).toBe(1);
    expect(request.status).toBe('trying');
    expect(request.result).toBeUndefined();
    expect(request.error).toBeUndefined();
    expect(rejectedWithError).toBeUndefined();

    tick(RETRY_DELAY - NEGLIGIBLE_AMOUNT_OF_TIME);
    expect(request.failedAttempts).toBe(1);

    cancel$.next();
    tick(RETRY_DELAY * 10);
    expect(request.failedAttempts).toBe(1);
    expect(request.status).toBe('canceled');
    expect(request.result).toBeUndefined();
    expect(request.error).toBeUndefined();
  }));
});

describe('retryWhileDisconnected', () => {
  const gatewayTimeout = new CommandError(CommandErrorCode.Other, 'Error invoking method: 504 Gateway Timeout');

  it('resolves with the result without retrying when the operation succeeds', fakeAsync(() => {
    const env = new RetryTestEnvironment(async () => 'response');
    tick();
    expect(env.result).toBe('response');
    expect(env.attempts).toBe(1);
  }));

  it('rejects without retrying when the failure is not caused by a lost connection', fakeAsync(() => {
    const env = new RetryTestEnvironment(() => Promise.reject(TEST_NON_NETWORK_ERROR));
    tick();
    expect(env.error).toBe(TEST_NON_NETWORK_ERROR);
    expect(env.attempts).toBe(1);
  }));

  it('waits as long as the app is offline, then retries', fakeAsync(() => {
    const env = new RetryTestEnvironment(async () => {
      if (env.attempts > 1) return 'response';
      env.online$.next(false);
      throw TEST_NON_NETWORK_ERROR;
    });
    tick(RETRY_DELAY * MAX_DISCONNECTED_RETRIES * 2);
    expect(env.attempts).toBe(1);
    expect(env.error).toBeUndefined();

    env.online$.next(true);
    tick();
    expect(env.result).toBe('response');
    expect(env.attempts).toBe(2);
  }));

  it('retries after a delay when a network error arrives before the app notices it is offline', fakeAsync(() => {
    const env = new RetryTestEnvironment(async () => {
      if (env.attempts > 1) return 'response';
      throw gatewayTimeout;
    });
    env.serverReachable = false;
    tick(RETRY_DELAY - 1);
    expect(env.attempts).toBe(1);

    tick(1);
    expect(env.result).toBe('response');
  }));

  it('rejects without retrying when the request times out at the gateway but the server is reachable', fakeAsync(() => {
    const env = new RetryTestEnvironment(() => Promise.reject(gatewayTimeout));
    tick();
    expect(env.error).toBe(gatewayTimeout);
    expect(env.attempts).toBe(1);
  }));

  it('gives up when the server stays unreachable while the app is online', fakeAsync(() => {
    const env = new RetryTestEnvironment(() => Promise.reject(gatewayTimeout));
    env.serverReachable = false;
    tick(RETRY_DELAY * MAX_DISCONNECTED_RETRIES - 1);
    expect(env.error).toBeUndefined();

    tick(1);
    expect(env.error).toBe(gatewayTimeout);
    expect(env.attempts).toBe(MAX_DISCONNECTED_RETRIES + 1);
  }));

  it('stops retrying and never settles once destroyed', fakeAsync(() => {
    const env = new RetryTestEnvironment(() => Promise.reject(gatewayTimeout));
    env.serverReachable = false;
    tick();
    env.destroy();
    tick(RETRY_DELAY * MAX_DISCONNECTED_RETRIES);
    expect(env.attempts).toBe(1);
    expect(env.result).toBeUndefined();
    expect(env.error).toBeUndefined();
  }));
});

class RetryTestEnvironment {
  readonly online$ = new BehaviorSubject<boolean>(true);
  /** Whether a ping to the server succeeds. */
  serverReachable = true;
  attempts = 0;
  result?: string;
  error?: unknown;
  private readonly destroyCallbacks: (() => void)[] = [];

  constructor(operation: () => Promise<string>) {
    const mockedOnlineStatusService = mock(OnlineStatusService);
    when(mockedOnlineStatusService.isOnline).thenCall(() => this.online$.value);
    when(mockedOnlineStatusService.checkOnline()).thenCall(async () => this.serverReachable);
    when(mockedOnlineStatusService.onlineStatus$).thenReturn(this.online$);
    const destroyRef: DestroyRef = {
      destroyed: false,
      onDestroy: callback => {
        this.destroyCallbacks.push(callback);
        return () => {};
      }
    };
    // Start after construction so that an operation can refer to the environment it was passed to.
    void Promise.resolve()
      .then(() =>
        retryWhileDisconnected(
          () => {
            this.attempts++;
            return operation();
          },
          instance(mockedOnlineStatusService),
          destroyRef
        )
      )
      .then(
        result => (this.result = result),
        error => (this.error = error)
      );
  }

  destroy(): void {
    for (const callback of this.destroyCallbacks) callback();
  }
}
