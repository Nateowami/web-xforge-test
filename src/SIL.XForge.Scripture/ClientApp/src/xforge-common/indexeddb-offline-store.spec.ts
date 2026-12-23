import { environment } from '../environments/environment';
import { IndexeddbOfflineStore } from './indexeddb-offline-store';
import { UserDoc } from './models/user-doc';
import { TypeRegistry } from './type-registry';

describe('IndexeddbOfflineStore', () => {
  it('can delete the database after failing to open it', async () => {
    const env = new TestEnvironment();
    await env.createDatabaseWithNewerVersion();
    await expectAsync(env.store.getAllIds(UserDoc.COLLECTION)).toBeRejected();

    // SUT
    await expectAsync(env.store.deleteDB()).toBeResolved();

    // The store is usable again, which it would not be if the newer database or the failed open were still there
    await expectAsync(env.store.getAllIds(UserDoc.COLLECTION)).toBeResolvedTo([]);
    await env.store.deleteDB();
  });
});

class TestEnvironment {
  readonly store = new IndexeddbOfflineStore(new TypeRegistry([UserDoc], [], []));

  /** The browser refuses to open a database whose version is newer than the requested one. */
  async createDatabaseWithNewerVersion(): Promise<void> {
    await this.store.deleteDB();
    await new Promise<void>((resolve, reject) => {
      const request: IDBOpenDBRequest = window.indexedDB.open('xforge', environment.offlineDBVersion + 1);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
    });
  }
}
