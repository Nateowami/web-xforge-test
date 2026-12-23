import { DestroyRef, NgZone } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MonoTypeOperatorFunction, Observable, OperatorFunction, Subject } from 'rxjs';
import { debounceTime, filter } from 'rxjs/operators';
import { hasStringProp } from '../../type-utils';

/**
 * Rxjs pipeable operator function to filters out null and undefined values.
 *
 * @returns {OperatorFunction<T | undefined, T>} An observable that emits only values that are not null or undefined.
 */
export function filterNullish<T>(): OperatorFunction<T | undefined | null, T> {
  return filter((value): value is T => value != null);
}

/**
 * Like `takeUntilDestroyed`, but catches and logs NG0911 errors (unless `options.logWarnings` is false).
 */
export function quietTakeUntilDestroyed<T>(
  destroyRef: DestroyRef,
  options = { logWarnings: true }
): MonoTypeOperatorFunction<T> {
  const stack = new Error().stack;
  const wrappedDestroyRef = {
    onDestroy(callback: () => void): () => void {
      try {
        return destroyRef.onDestroy(callback);
      } catch (error) {
        const isNG0911 = hasStringProp(error, 'message') && error.message.includes('NG0911');
        if (isNG0911 && options.logWarnings) {
          console.warn('NG0911 error caught and ignored. Original stack: ', stack);
        }
        if (!isNG0911) throw error;
        callback();
        return () => {};
      }
    },
    destroyed: destroyRef.destroyed
  };
  return takeUntilDestroyed(wrappedDestroyRef);
}

/**
 * Creates an observable that emits once the size of the element has stopped changing for `debounceMs`, whatever the
 * cause (such as the window being resized, or a neighbouring pane being shown or hidden). It also emits `debounceMs`
 * after subscription.
 *
 * Hiding the element (such as by switching to another tab) counts as a resize to zero, and showing it again as another.
 *
 * Zone.js does not patch ResizeObserver, so its callback and the debounce timer run outside the Angular zone. Only the
 * debounced emission enters the zone, so a drag that resizes the element every frame triggers change detection once.
 */
export function fromElementResize(
  element: Element,
  ngZone: NgZone,
  debounceMs: number
): Observable<ResizeObserverEntry[]> {
  return new Observable<ResizeObserverEntry[]>(subscriber => {
    const resizes$ = new Subject<ResizeObserverEntry[]>();
    const subscription = resizes$
      .pipe(debounceTime(debounceMs))
      .subscribe(entries => ngZone.run(() => subscriber.next(entries)));
    const resizeObserver = new ResizeObserver(entries => resizes$.next(entries));
    resizeObserver.observe(element);

    return () => {
      resizeObserver.disconnect();
      subscription.unsubscribe();
    };
  });
}
