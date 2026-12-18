import { DATABASE_NAME } from './indexeddb-offline-store';

/** The object stores of an offline database, each with the key paths of its indexes by index name. */
export interface OfflineDBSchema {
  [store: string]: { [index: string]: string | string[] };
}

export function openOfflineDB(version?: number, upgrade?: (db: IDBDatabase) => void): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = window.indexedDB.open(DATABASE_NAME, version);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
    request.onupgradeneeded = () => upgrade?.(request.result);
  });
}

/** Reads the object stores and indexes of the offline database. */
export async function getOfflineDBSchema(): Promise<OfflineDBSchema> {
  const db = await openOfflineDB();
  const schema: OfflineDBSchema = {};
  const storeNames = Array.from(db.objectStoreNames);
  const transaction = db.transaction(storeNames);
  for (const storeName of storeNames) {
    const objectStore = transaction.objectStore(storeName);
    schema[storeName] = {};
    for (const indexName of Array.from(objectStore.indexNames)) {
      schema[storeName][indexName] = objectStore.index(indexName).keyPath;
    }
  }
  db.close();
  return schema;
}
