import { OfflineData } from '../offline-store';
import { Snapshot } from './snapshot';

/**
 * The model for a snapshot that is stored in the offline store.
 */
export interface RealtimeOfflineData extends OfflineData, Snapshot {
  pendingOps: any[];
}

/**
 * Whether the offline snapshot holds changes the server has not acknowledged: ops that are still pending, or a doc that
 * was created locally (it has no version until the server acknowledges its creation).
 */
export function hasUnsentChanges(offlineData: RealtimeOfflineData): boolean {
  return offlineData.v == null || offlineData.pendingOps.length > 0;
}
