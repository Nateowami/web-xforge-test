import { DestroyRef } from '@angular/core';
import { fakeAsync, TestBed, tick } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { types } from 'sharedb/lib/client';
import { instance, mock, verify, when } from 'ts-mockito';
import { SFProjectProfileDoc } from '../app/core/models/sf-project-profile-doc';
import { SF_TYPE_REGISTRY } from '../app/core/models/sf-type-registry';
import { MemoryRealtimeDocAdapter } from './memory-realtime-remote-store';
import { RealtimeDoc } from './models/realtime-doc';
import { RealtimeOfflineData } from './models/realtime-offline-data';
import { RealtimeQuery } from './models/realtime-query';
import { isReadDeniedError } from './realtime-remote-store';
import { RealtimeService } from './realtime.service';
import { provideTestRealtime } from './test-realtime-providers';
import { configureTestingModule } from './test-utils';

describe('RealtimeService', () => {
  configureTestingModule(() => ({
    providers: [provideTestRealtime(SF_TYPE_REGISTRY)]
  }));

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

  describe('subscribe', () => {
    // fakeAsync fails the test on an unhandled rejection, which is what would show the user an error dialog
    it('only rejects to the caller when denied, and can subscribe again later', fakeAsync(() => {
      const service: RealtimeService = TestBed.inject(RealtimeService);
      const doc: RealtimeDoc = service.get(SFProjectProfileDoc.COLLECTION, 'project01');
      const adapter = doc.adapter as MemoryRealtimeDocAdapter;
      // The doc is not in IndexedDB, so subscribing waits for the server
      adapter.type = undefined;
      const subscribeSpy = spyOn(adapter, 'subscribe').and.callFake(() => {
        // ShareDB reports the doc as idle when a subscription fails. The in-memory idle$ never emits, but RealtimeDoc
        // handles remoteChanges$ the same way.
        adapter.remoteChanges$.next([]);
        return Promise.reject(new Error('403: Permission denied (read)'));
      });
      let error: unknown;
      doc.subscribe().catch((e: unknown) => (error = e));
      tick();
      expect(isReadDeniedError(error)).toBe(true);

      subscribeSpy.and.resolveTo();
      let subscribed = false;
      void doc.subscribe().then(() => (subscribed = true));
      tick();
      expect(subscribed).toBe(true);
    }));

    it('does not wait for the server when the doc is in IndexedDB, so it is no access check', fakeAsync(() => {
      const service: RealtimeService = TestBed.inject(RealtimeService);
      const doc: RealtimeDoc = service.get(SFProjectProfileDoc.COLLECTION, 'project01');
      const adapter = doc.adapter as MemoryRealtimeDocAdapter;
      adapter.type = undefined;
      const offlineData: RealtimeOfflineData = { id: 'project01', v: 1, data: {}, type: 'json0', pendingOps: [] };
      spyOn(service.offlineStore, 'get').and.resolveTo(offlineData);
      // The in-memory adapter does not load the snapshot itself
      spyOn(adapter, 'ingestSnapshot').and.callFake(async () => {
        adapter.type = types.map['json0'];
      });
      // The server never answers
      const subscribeSpy = spyOn(adapter, 'subscribe').and.returnValue(new Promise<void>(() => {}));
      let subscribed = false;
      void doc.subscribe().then(() => (subscribed = true));
      tick();
      expect(subscribeSpy).toHaveBeenCalled();
      expect(subscribed).toBe(true);
    }));
  });
});
