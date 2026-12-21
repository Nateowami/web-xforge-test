import { DestroyRef } from '@angular/core';

/** This class is a helper for tests: a DestroyRef that a test can destroy, e.g. to simulate the user leaving a page. */
export class TestDestroyRef implements DestroyRef {
  destroyed = false;
  private readonly callbacks = new Set<() => void>();

  onDestroy(callback: () => void): () => void {
    this.callbacks.add(callback);
    return () => this.callbacks.delete(callback);
  }

  destroy(): void {
    this.destroyed = true;
    for (const callback of this.callbacks) callback();
    this.callbacks.clear();
  }
}
