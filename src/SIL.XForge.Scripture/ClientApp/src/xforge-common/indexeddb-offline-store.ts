import { Injectable } from '@angular/core';
import { isEqual, isObjectLike } from 'lodash-es';
import { OfflineData, OfflineStore } from './offline-store';
import { ObjectFilter, performQuery, PrimitiveType, QueryParameters, QueryResults } from './query-parameters';
import { TypeRegistry } from './type-registry';

export const DATABASE_NAME = 'xforge';

/**
 * The version of the offline database's schema, i.e. its object stores and their indexes. Existing offline databases
 * are only upgraded to a changed schema when this version changes, so increment it whenever a registered type or its
 * INDEX_PATHS change. sf-type-registry.spec.ts fails until this is done.
 */
export const OFFLINE_DB_VERSION = 9;

function getAllFromCursor<T extends OfflineData>(
  store: IDBObjectStore | IDBIndex,
  query?: IDBValidKey | IDBKeyRange
): Promise<T[]> {
  return new Promise<T[]>((resolve, reject) => {
    const request = store.getAll(query);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

function getKeyRange(filter: PrimitiveType | ObjectFilter): IDBKeyRange | undefined {
  if (filter === undefined || isObjectLike(filter)) {
    return undefined;
  }
  return IDBKeyRange.only(filter);
}

type IndexPath = string | { [x: string]: number | string } | [string, unknown];

/** Converts index paths to IndexedDB key paths, keyed by index name. */
function getIndexKeyPaths(indexPaths: IndexPath[] = []): Map<string, string | string[]> {
  const keyPaths = new Map<string, string | string[]>();
  for (const path of indexPaths) {
    if (typeof path === 'string') {
      keyPaths.set(path, `data.${path}`);
    } else if (Array.isArray(path)) {
      // Index options are not supported in IndexedDB, so we ignore them.
      keyPaths.set(path[0], `data.${path[0]}`);
    } else {
      keyPaths.set(
        Object.keys(path).join('_'),
        Object.keys(path).map(key => `data.${key}`)
      );
    }
  }
  return keyPaths;
}

/**
 * Makes the indexes of the object store match the specified index paths. Missing indexes are created, indexes whose key
 * path has changed are recreated, and indexes that are not specified are removed. This can only be called during a
 * version change transaction.
 */
function updateIndexes(objectStore: IDBObjectStore, indexPaths?: IndexPath[]): void {
  const keyPaths = getIndexKeyPaths(indexPaths);
  for (const name of Array.from(objectStore.indexNames)) {
    const keyPath = keyPaths.get(name);
    if (keyPath == null || !isEqual(objectStore.index(name).keyPath, keyPath)) {
      objectStore.deleteIndex(name);
    }
  }
  for (const [name, keyPath] of keyPaths) {
    if (!objectStore.indexNames.contains(name)) {
      objectStore.createIndex(name, keyPath);
    }
  }
}

/**
 * This class is an IndexedDB-based implementation of the real-time offline store.
 */
@Injectable({
  providedIn: 'root'
})
export class IndexeddbOfflineStore extends OfflineStore {
  private openDBPromise?: Promise<IDBDatabase>;

  constructor(private readonly typeRegistry: TypeRegistry) {
    super();
  }

  async getAllIds(collection: string): Promise<string[]> {
    const db = await this.openDB();

    const transaction = db.transaction(collection);
    const objectStore = transaction.objectStore(collection);

    return await new Promise<string[]>((resolve, reject) => {
      const results: string[] = [];
      const request = objectStore.openKeyCursor();
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const cursor = request.result;
        if (cursor != null) {
          results.push(cursor.key.toString());
          cursor.continue();
        } else {
          resolve(results);
        }
      };
    });
  }

  async getAll<T extends OfflineData>(collection: string): Promise<T[]> {
    const db = await this.openDB();

    const transaction = db.transaction(collection);
    const objectStore = transaction.objectStore(collection);

    return await getAllFromCursor(objectStore);
  }

  /** When offline this may return or it might wait until the user comes online before returning. */
  async get<T extends OfflineData>(collection: string, id: string): Promise<T | undefined> {
    const db = await this.openDB();

    const transaction = db.transaction(collection);
    const objectStore = transaction.objectStore(collection);

    return await new Promise<T>((resolve, reject) => {
      const request = objectStore.get(id);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
  }

  async query<T extends OfflineData>(collection: string, parameters: QueryParameters): Promise<QueryResults<T>> {
    const db = await this.openDB();
    const transaction = db.transaction(collection);
    const objectStore = transaction.objectStore(collection);
    let snapshots: T[] | undefined;
    for (const key of Object.keys(parameters)) {
      if (objectStore.indexNames.contains(key)) {
        const filter = parameters[key] as PrimitiveType | ObjectFilter;
        const keyRange = getKeyRange(filter);
        if (keyRange !== undefined) {
          const index = objectStore.index(key);
          snapshots = await getAllFromCursor(index, keyRange);
          break;
        }
      }
    }
    snapshots ??= await this.getAll(collection);
    return performQuery(parameters, snapshots);
  }

  async put(collection: string, offlineData: OfflineData): Promise<void> {
    const db = await this.openDB();

    const transaction = db.transaction(collection, 'readwrite');
    const objectStore = transaction.objectStore(collection);

    await new Promise<void>((resolve, reject) => {
      const request = objectStore.put(offlineData);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve();
    });

    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      // The transaction is aborted if the storage quota has been exceeded. We want to handle that if it happens.
      transaction.onabort = event => {
        const target = event.target as IDBTransaction;
        reject(target.error);
      };
    });
  }

  async delete(collection: string, id: string): Promise<void> {
    const db = await this.openDB();

    const transaction = db.transaction(collection, 'readwrite');
    const objectStore = transaction.objectStore(collection);

    await new Promise<void>((resolve, reject) => {
      const request = objectStore.delete(id);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve();
    });
  }

  async deleteDB(): Promise<void> {
    await this.closeDB();
    await new Promise<void>((resolve, reject) => {
      const request = window.indexedDB.deleteDatabase(DATABASE_NAME);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve();
    });
  }

  private openDB(): Promise<IDBDatabase> {
    if (this.openDBPromise != null) {
      return this.openDBPromise;
    }
    this.openDBPromise = new Promise<IDBDatabase>((resolve, reject) => {
      if (!window.indexedDB) {
        return reject(new Error('IndexedDB is not available in this browser. Please use a different browser.'));
      }
      const request = window.indexedDB.open(DATABASE_NAME, OFFLINE_DB_VERSION);
      request.onerror = () => {
        // The database has already been upgraded to a later version by a newer version of the app
        if (request.error?.name === 'VersionError') {
          this.outdated.next();
        }
        reject(request.error);
      };
      request.onsuccess = () => {
        const db = request.result;
        // close on version change so we don't block the deletion or upgrade of the database from a different tab/window
        db.onversionchange = event => {
          if (event.newVersion != null && event.newVersion > OFFLINE_DB_VERSION) {
            this.outdated.next();
          }
          void this.closeDB();
        };
        resolve(db);
      };
      request.onupgradeneeded = () => {
        const db = request.result;
        const transaction = request.transaction!;
        const storeNames = db.objectStoreNames;
        const getObjectStore = (collection: string): IDBObjectStore =>
          storeNames.contains(collection)
            ? transaction.objectStore(collection)
            : db.createObjectStore(collection, { keyPath: 'id' });
        // Existing object stores are updated too, so that indexes added since the database was created are available
        for (const docType of this.typeRegistry.docTypes) {
          updateIndexes(getObjectStore(docType.COLLECTION), docType.INDEX_PATHS);
        }
        for (const fileType of this.typeRegistry.fileTypes) {
          updateIndexes(getObjectStore(fileType));
        }
        for (const featureType of this.typeRegistry.customTypes) {
          updateIndexes(getObjectStore(featureType));
        }
      };
    });
    // Don't keep a failed open, so that the next call tries again
    const openDBPromise = this.openDBPromise;
    openDBPromise.catch(() => {
      if (this.openDBPromise === openDBPromise) {
        this.openDBPromise = undefined;
      }
    });
    return openDBPromise;
  }

  private async closeDB(): Promise<void> {
    if (this.openDBPromise != null) {
      // There is nothing to close if the database failed to open
      const db = await this.openDBPromise.catch(() => undefined);
      db?.close();
      this.openDBPromise = undefined;
    }
  }
}
