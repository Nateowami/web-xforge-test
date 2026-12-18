import { DATABASE_NAME, IndexeddbOfflineStore, OFFLINE_DB_VERSION } from './indexeddb-offline-store';
import { RealtimeDocConstructor } from './models/realtime-doc';
import { OfflineData } from './offline-store';
import { getOfflineDBSchema, openOfflineDB } from './test-offline-db';
import { TypeRegistry } from './type-registry';

class TestDoc {
  static readonly COLLECTION = 'test_docs';
  static readonly INDEX_PATHS = ['projectRef', { projectRef: 1, bookNum: 1 }];
}

class OtherDoc {
  static readonly COLLECTION = 'other_docs';
  static readonly INDEX_PATHS = ['projectRef'];
}

describe('IndexeddbOfflineStore', () => {
  let store: IndexeddbOfflineStore;

  beforeEach(async () => {
    await deleteDatabase();
    const typeRegistry = new TypeRegistry([TestDoc, OtherDoc] as unknown as RealtimeDocConstructor[], [], ['custom']);
    store = new IndexeddbOfflineStore(typeRegistry);
  });

  afterEach(async () => {
    await store.deleteDB();
  });

  it('creates object stores and indexes for a new database', async () => {
    await store.getAll(TestDoc.COLLECTION);

    const indexes = await getOfflineDBSchema();
    expect(Object.keys(indexes).sort()).toEqual(['custom', 'other_docs', 'test_docs']);
    expect(indexes['test_docs']).toEqual({
      projectRef: 'data.projectRef',
      projectRef_bookNum: ['data.projectRef', 'data.bookNum']
    });
    expect(indexes['other_docs']).toEqual({ projectRef: 'data.projectRef' });
    expect(indexes['custom']).toEqual({});
  });

  it('updates the indexes of existing object stores when the database version changes', async () => {
    // Create a database from an older version, where an index is missing, an index has a different key path,
    // and there is an index that is no longer used
    await createDatabase(OFFLINE_DB_VERSION - 1, db => {
      const testDocs = db.createObjectStore(TestDoc.COLLECTION, { keyPath: 'id' });
      testDocs.createIndex('projectRef_bookNum', ['data.projectRef', 'data.chapterNum']);
      testDocs.createIndex('removed', 'data.removed');
      testDocs.put({ id: 'doc01', data: { projectRef: 'project01', bookNum: 40 } });
      testDocs.put({ id: 'doc02', data: { projectRef: 'project02', bookNum: 40 } });
    });

    const { results } = await store.query(TestDoc.COLLECTION, { projectRef: 'project01' });

    expect((results as OfflineData[]).map(r => r.id)).toEqual(['doc01']);
    const indexes = await getOfflineDBSchema();
    expect(Object.keys(indexes).sort()).toEqual(['custom', 'other_docs', 'test_docs']);
    expect(indexes['test_docs']).toEqual({
      projectRef: 'data.projectRef',
      projectRef_bookNum: ['data.projectRef', 'data.bookNum']
    });
    expect(await store.getAllIds(TestDoc.COLLECTION)).toEqual(['doc01', 'doc02']);
  });

  it('reports that it is outdated when a newer version of the app upgrades the database', async () => {
    let outdated = false;
    store.outdated$.subscribe(() => (outdated = true));
    await store.getAll(TestDoc.COLLECTION);

    // This would never finish if the store kept its connection open
    await createDatabase(OFFLINE_DB_VERSION + 1, () => {});

    expect(outdated).toBe(true);
    await expectAsync(store.getAll(TestDoc.COLLECTION)).toBeRejectedWithError(DOMException, /version/i);
    // The failed open is not kept, so the database can be deleted (as on log out) and then created again
    await store.deleteDB();
    expect(await store.getAll(TestDoc.COLLECTION)).toEqual([]);
  });

  it('reports that it is outdated when the database has a newer version', async () => {
    let outdated = false;
    store.outdated$.subscribe(() => (outdated = true));
    await createDatabase(OFFLINE_DB_VERSION + 1, () => {});

    await expectAsync(store.getAll(TestDoc.COLLECTION)).toBeRejected();

    expect(outdated).toBe(true);
  });

  it('does not report that it is outdated when the database is deleted by another tab', async () => {
    let outdated = false;
    store.outdated$.subscribe(() => (outdated = true));
    await store.getAll(TestDoc.COLLECTION);

    await deleteDatabase();

    expect(outdated).toBe(false);
    expect(await store.getAll(TestDoc.COLLECTION)).toEqual([]);
  });
});

async function createDatabase(version: number, upgrade: (db: IDBDatabase) => void): Promise<void> {
  const db = await openOfflineDB(version, upgrade);
  db.close();
}

function deleteDatabase(): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const request = window.indexedDB.deleteDatabase(DATABASE_NAME);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve();
  });
}
