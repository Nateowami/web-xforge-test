import { Observable, ReplaySubject } from 'rxjs';
import { QueryParameters, QueryResults } from './query-parameters';

export interface OfflineData {
  id: string;
}

/**
 * This is the abstract base class for offline store implementations. An offline store is responsible for saving and
 * retrieving offline data in the browser.
 */
export abstract class OfflineStore {
  protected readonly outdated = new ReplaySubject<void>(1);

  /**
   * Emits when a newer version of the app has upgraded the offline store. This page's code can no longer open it, so
   * the page must be reloaded.
   */
  get outdated$(): Observable<void> {
    return this.outdated.asObservable();
  }

  abstract getAllIds(collection: string): Promise<string[]>;
  abstract getAll<T extends OfflineData>(collection: string): Promise<T[]>;
  abstract query<T extends OfflineData>(collection: string, parameters: QueryParameters): Promise<QueryResults<T>>;
  abstract get<T extends OfflineData>(collection: string, id: string): Promise<T | undefined>;
  abstract put(collection: string, offlineData: OfflineData): Promise<void>;
  abstract delete(collection: string, id: string): Promise<void>;
  abstract deleteDB(): Promise<void>;
}
