import { HttpClient } from '@angular/common/http';
import { DestroyRef, Inject, Injectable } from '@angular/core';
import { BehaviorSubject, firstValueFrom, fromEvent, merge, Observable, of } from 'rxjs';
import { filter, map, take, timeout } from 'rxjs/operators';
import { quietTakeUntilDestroyed } from 'xforge-common/util/rxjs-util';
import { NAVIGATOR } from './browser-globals';

/** A ping timeout for callers that keep the user waiting on the answer, so a stalled network can't hang them. */
export const USER_FACING_PING_TIMEOUT_MS = 5000;

@Injectable({
  providedIn: 'root'
})
export class OnlineStatusService {
  readonly onlineBrowserStatus$: Observable<boolean>;
  readonly onlineStatus$: Observable<boolean>;
  protected appOnlineStatus$: BehaviorSubject<boolean>;
  protected windowOnLineStatus$: BehaviorSubject<boolean>;
  private webSocketStatus$: BehaviorSubject<boolean | null> = new BehaviorSubject<boolean | null>(null);

  constructor(
    protected readonly http: HttpClient,
    @Inject(NAVIGATOR) protected readonly navigator: Navigator,
    private destroyRef: DestroyRef
  ) {
    this.appOnlineStatus$ = new BehaviorSubject<boolean>(this.navigator.onLine);
    this.windowOnLineStatus$ = new BehaviorSubject<boolean>(this.navigator.onLine);
    this.onlineBrowserStatus$ = this.windowOnLineStatus$.asObservable();
    this.onlineStatus$ = this.appOnlineStatus$.asObservable();
    // Check for any online changes from the browser window
    merge(
      of(this.navigator.onLine),
      fromEvent(window, 'online').pipe(map(() => true)),
      fromEvent(window, 'offline').pipe(map(() => false))
    )
      .pipe(quietTakeUntilDestroyed(this.destroyRef))
      .subscribe(status => {
        // Note that this isn't 100% as accurate as it sounds. "Online" simply means a valid network connection
        // and not a valid Internet connection. The websocket is another fallback which is constantly polled
        this.windowOnLineStatus$.next(status);
      });

    // Check for changes to the online status or from the web socket status
    merge(this.windowOnLineStatus$.asObservable(), this.webSocketStatus$.asObservable())
      .pipe(quietTakeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        // The app is "online" if the browser/network thinks it's online AND
        // we have a valid web socket connection OR
        //    the web socket hasn't yet had a chance to connect i.e. (null) when the app first loads
        this.appOnlineStatus$.next(this.windowOnLineStatus$.getValue() && this.webSocketStatus$.getValue() !== false);
      });
  }

  get isBrowserOnline(): boolean {
    return this.windowOnLineStatus$.getValue();
  }

  get isOnline(): boolean {
    return this.appOnlineStatus$.getValue();
  }

  set webSocketResponse(status: boolean) {
    if (status !== this.webSocketStatus$.getValue()) {
      this.webSocketStatus$.next(status);
    }
  }

  /**
   * Returns a promise that will resolve immediately if the user is online, or when the user comes online.
   */
  get online(): Promise<void> {
    return new Promise<void>(resolve => {
      void firstValueFrom(
        this.onlineStatus$.pipe(
          filter(isOnline => isOnline),
          take(1)
        )
      ).then(() => resolve());
    });
  }

  /**
   * Pings the server. Resolves false if the browser is offline, or the ping fails or (when `timeoutMs` is given) takes
   * longer than `timeoutMs`.
   */
  async checkOnline(timeoutMs?: number): Promise<boolean> {
    if (!this.navigator.onLine) {
      return false;
    }
    try {
      let ping$ = this.http.get('ping', { responseType: 'text' });
      if (timeoutMs != null) ping$ = ping$.pipe(timeout(timeoutMs));
      return (await firstValueFrom(ping$)) === 'ok';
    } catch {
      return false;
    }
  }
}
