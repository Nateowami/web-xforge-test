import { DestroyRef } from '@angular/core';
import { fakeAsync, TestBed, tick } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { instance, mock, verify, when } from 'ts-mockito';
import { SF_TYPE_REGISTRY } from '../app/core/models/sf-type-registry';
import { MemoryRealtimeDocAdapter } from './memory-realtime-remote-store';
import { RealtimeDoc } from './models/realtime-doc';
import { RealtimeQuery } from './models/realtime-query';
import { UserDoc } from './models/user-doc';
import { isReadDeniedError } from './realtime-remote-store';
import { RealtimeService } from './realtime.service';
import { provideTestRealtime } from './test-realtime-providers';
import { configureTestingModule } from './test-utils';

describe('RealtimeService', () => {
  configureTestingModule(() => ({
    providers: [provideTestRealtime(SF_TYPE_REGISTRY)]
  }));

  describe('subscribe', () => {
    it('can subscribe again after the server refuses access', fakeAsync(() => {
      const service: RealtimeService = TestBed.inject(RealtimeService);
      const doc: UserDoc = service.get<UserDoc>(UserDoc.COLLECTION, 'user01');
      const adapter = doc.adapter as MemoryRealtimeDocAdapter;
      // Make the doc appear not loaded, since subscribing to a loaded doc does not wait for the server
      adapter.type = undefined;
      const adapterSubscribe = spyOn(adapter, 'subscribe').and.callFake(async () => {
        // As with ShareDB, the doc emits an event at the time the subscribe fails
        adapter.remoteChanges$.next([]);
        throw new Error('403: Permission denied (read)');
      });

      let error: unknown;
      service.subscribe(UserDoc.COLLECTION, 'user01').catch((e: unknown) => (error = e));
      // An unhandled rejection, in addition to the one the caller handles, would make tick() throw
      tick();
      expect(isReadDeniedError(error)).toBe(true);

      adapterSubscribe.and.resolveTo();
      let subscribed = false;
      void service.subscribe(UserDoc.COLLECTION, 'user01').then(() => (subscribed = true));
      tick();
      expect(subscribed).toBe(true);
      expect(adapterSubscribe).toHaveBeenCalledTimes(2);
    }));
  });

  describe('manageQuery', () => {
    let service: RealtimeService;
    let destroyRef: DestroyRef;
    let mockQuery: RealtimeQuery<RealtimeDoc>;
    let queryInstance: RealtimeQuery<RealtimeDoc>;
    let ready$: BehaviorSubject<boolean>;
    let onDestroyCallback: () => void;

    beforeEach(() => {
      service = TestBed.inject(RealtimeService);

      ready$ = new BehaviorSubject<boolean>(false);
      mockQuery = mock(RealtimeQuery);
      when(mockQuery.ready$).thenReturn(ready$);
      queryInstance = instance(mockQuery);

      destroyRef = {
        onDestroy: (callback: () => void) => {
          onDestroyCallback = callback;
        }
      } as DestroyRef;
    });

    afterEach(() => {
      expect(true).toBe(true); // Suppress 'no expectations' warning
    });

    it('should dispose query when component is destroyed', fakeAsync(() => {
      const queryPromise = Promise.resolve(queryInstance);
      service['manageQuery'](queryPromise, destroyRef);

      onDestroyCallback();
      tick(5000);

      verify(mockQuery.dispose()).once();
    }));

    it('should dispose query immediately if view is already destroyed', fakeAsync(() => {
      const queryPromise = Promise.resolve(queryInstance);
      const destroyedRef = {
        onDestroy: () => {
          throw new Error('View destroyed');
        },
        destroyed: true
      } as DestroyRef;

      service['manageQuery'](queryPromise, destroyedRef);
      tick();

      verify(mockQuery.dispose()).once();
    }));

    it('should dispose query when ready$ emits true', fakeAsync(() => {
      const queryPromise = Promise.resolve(queryInstance);
      service['manageQuery'](queryPromise, destroyRef);
      onDestroyCallback();

      ready$.next(true);
      tick();

      verify(mockQuery.dispose()).once();
    }));

    it('should dispose query after timeout if not ready', fakeAsync(() => {
      const queryPromise = Promise.resolve(queryInstance);
      service['manageQuery'](queryPromise, destroyRef);
      onDestroyCallback();

      tick(5000);

      verify(mockQuery.dispose()).once();
    }));
  });
});
