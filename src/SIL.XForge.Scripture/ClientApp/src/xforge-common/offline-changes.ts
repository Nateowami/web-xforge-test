import { FileOfflineData, isPendingFileDeletion, isPendingFileUpload } from './models/file-offline-data';
import { hasUnsentChanges, RealtimeOfflineData } from './models/realtime-offline-data';
import { OfflineStore } from './offline-store';
import { TypeRegistry } from './type-registry';

/**
 * Whether the offline store holds changes that have not yet been sent to the server, and so would be lost if the
 * offline store were deleted. Pending ops are written to the offline store as soon as they are submitted, so this
 * includes changes to docs that are not currently loaded.
 */
export async function hasUnsentOfflineChanges(
  offlineStore: OfflineStore,
  typeRegistry: TypeRegistry
): Promise<boolean> {
  for (const docType of typeRegistry.docTypes) {
    if (await offlineStore.some<RealtimeOfflineData>(docType.COLLECTION, hasUnsentChanges)) return true;
  }
  for (const fileType of typeRegistry.fileTypes) {
    const isUnsent = (file: FileOfflineData): boolean => isPendingFileDeletion(file) || isPendingFileUpload(file);
    if (await offlineStore.some<FileOfflineData>(fileType, isUnsent)) return true;
  }
  return false;
}
