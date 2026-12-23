import { Component, DestroyRef, NgZone, OnDestroy } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, from, Observable, Subscription } from 'rxjs';
import { filterNullish, fromElementResize, quietTakeUntilDestroyed } from './rxjs-util';

describe('filterNullUndefined', () => {
  it('should filter out only null and undefined values', () => {
    const source$: Observable<number | string | boolean | object | bigint | undefined | null> = from([
      0,
      1,
      undefined,
      null,
      NaN,
      {},
      'hello',
      '',
      null,
      false,
      undefined,
      -0,
      0n
    ]);
    const result$: Observable<number | string | boolean | object | bigint> = source$.pipe(filterNullish());

    const expected: (number | string | boolean | object | bigint)[] = [0, 1, NaN, {}, 'hello', '', false, -0, 0n];
    const result: (number | string | boolean | object | bigint)[] = [];
    result$.subscribe(value => result.push(value));

    expect(result).toEqual(expected);
  });
});

describe('quietTakeUntilDestroyed', () => {
  it('should unsubscribe observables when the destroyRef callback is called', () => {
    let onDestroyCallback: () => void;
    const destroyRef: DestroyRef = {
      onDestroy: (callback: () => void) => {
        onDestroyCallback = callback;
        return () => {};
      },
      destroyed: false
    };

    let completed = false;

    new BehaviorSubject(1).pipe(quietTakeUntilDestroyed(destroyRef)).subscribe({
      complete: () => {
        completed = true;
      }
    });

    expect(completed).toBeFalse();
    onDestroyCallback!();
    expect(completed).toBeTrue();
  });

  it('should unsubscribe when the component is destroyed', () => {
    const fixture = TestBed.createComponent(QuietTakeUntilDestroyedTestComponent);
    const component = fixture.componentInstance;
    expect(component.mainSubjectCompleted).toBeFalse();
    expect(component.subjectCreatedAfterDestroyCompleted).toBeFalse();
    fixture.destroy();
    expect(component.mainSubjectCompleted).toBeTrue();
    expect(component.subjectCreatedAfterDestroyCompleted).toBeTrue();
  });
});

describe('fromElementResize', () => {
  const debounceMs = 50;
  let env: FromElementResizeTestEnvironment;

  afterEach(() => {
    env.subscription.unsubscribe();
    env.element.remove();
  });

  it('should emit when the element is resized without the window being resized', async () => {
    env = new FromElementResizeTestEnvironment(debounceMs);
    await env.settle();
    expect(env.emittedWidths).toEqual([100]);

    env.element.style.width = '300px';
    await env.settle();

    expect(env.emittedWidths).toEqual([100, 300]);
  });

  it('should stop emitting when unsubscribed', async () => {
    env = new FromElementResizeTestEnvironment(debounceMs);
    await env.settle();

    env.element.style.width = '300px';
    // Wait until the resize has been reported, so that the debounce is pending
    await env.nextFrames();
    env.subscription.unsubscribe();
    await env.settle();

    expect(env.emittedWidths).toEqual([100]);
  });

  it('should enter the Angular zone once for a series of resizes', async () => {
    env = new FromElementResizeTestEnvironment(debounceMs);
    await env.settle();
    env.zoneEntryCount = 0;
    env.emittedInZone = [];

    for (const width of [150, 200, 250, 300]) {
      env.element.style.width = `${width}px`;
      await env.nextFrames();
    }
    await env.settle();

    expect(env.emittedInZone).toEqual([true]);
    expect(env.zoneEntryCount).toBe(1);
  });
});

@Component({})
class QuietTakeUntilDestroyedTestComponent implements OnDestroy {
  mainSubjectCompleted = false;
  subjectCreatedAfterDestroyCompleted = false;

  constructor(private destroyRef: DestroyRef) {
    new BehaviorSubject(1).pipe(quietTakeUntilDestroyed(this.destroyRef)).subscribe({
      complete: () => {
        this.mainSubjectCompleted = true;
      }
    });
  }

  ngOnDestroy(): void {
    new BehaviorSubject(1).pipe(quietTakeUntilDestroyed(this.destroyRef, { logWarnings: false })).subscribe({
      complete: () => {
        this.subjectCreatedAfterDestroyCompleted = true;
      }
    });
  }
}

class FromElementResizeTestEnvironment {
  readonly element: HTMLElement = document.createElement('div');
  readonly subscription: Subscription;
  readonly emittedWidths: number[] = [];
  emittedInZone: boolean[] = [];
  /** How many times the Angular zone has been entered, each of which triggers change detection in the app. */
  zoneEntryCount = 0;

  constructor(private readonly debounceMs: number) {
    this.element.style.width = '100px';
    this.element.style.height = '50px';
    document.body.appendChild(this.element);

    const ngZone: NgZone = TestBed.inject(NgZone);
    this.subscription = fromElementResize(this.element, ngZone, debounceMs).subscribe(entries => {
      this.emittedWidths.push(entries[0].contentRect.width);
      this.emittedInZone.push(NgZone.isInAngularZone());
    });
    this.subscription.add(ngZone.onUnstable.subscribe(() => this.zoneEntryCount++));
  }

  /** ResizeObserver notifications are delivered after layout, so wait until a frame has been rendered. */
  nextFrames(): Promise<void> {
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  }

  /**
   * Waits for the ResizeObserver to report and for the debounce to pass. ResizeObserver runs on real frames, which
   * fakeAsync cannot advance, so this waits in real time.
   */
  async settle(): Promise<void> {
    await this.nextFrames();
    await new Promise(resolve => setTimeout(resolve, this.debounceMs + 50));
  }
}
