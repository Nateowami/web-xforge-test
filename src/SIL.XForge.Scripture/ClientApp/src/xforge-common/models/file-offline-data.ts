import { OfflineData } from '../offline-store';

export enum FileType {
  Audio = 'audio',
  TrainingData = 'training-data'
}

export function createUploadFileData(
  dataCollection: string,
  dataId: string,
  projectRef: string,
  realtimeDocRef: string,
  blob: Blob,
  filename: string
): FileOfflineData & { blob: Blob } {
  return { dataCollection, id: dataId, projectRef, realtimeDocRef, blob, filename };
}

export function createDeletionFileData(
  dataCollection: string,
  dataId: string,
  projectRef: string,
  ownerRef: string
): FileOfflineData {
  return { dataCollection, id: dataId, projectRef, deleteRef: ownerRef };
}

export function createStorageFileData(
  dataCollection: string,
  dataId: string,
  onlineUrl: string,
  blob: Blob
): FileOfflineData {
  return { dataCollection, id: dataId, onlineUrl, blob };
}

export interface FileOfflineData extends OfflineData {
  dataCollection: string;
  projectRef?: string;
  realtimeDocRef?: string;
  blob?: Blob;
  /**
   * The url of the file stored on the server. This data instance is stale if onlineUrl does not match the audio url
   * stored in the real-time doc.
   */
  onlineUrl?: string;
  filename?: string;
  deleteRef?: string;
}

/** Whether the file was deleted locally and the deletion has not yet been sent to the server. */
export function isPendingFileDeletion(
  fileData: FileOfflineData
): fileData is FileOfflineData & { deleteRef: string; projectRef: string } {
  return fileData.deleteRef != null && fileData.projectRef != null;
}

/**
 * Whether the file was added locally and has not yet been uploaded to the server. This is also true of a pending
 * deletion, so check isPendingFileDeletion first where the difference matters.
 */
export function isPendingFileUpload(fileData: FileOfflineData): fileData is FileOfflineData & { projectRef: string } {
  return fileData.onlineUrl == null && fileData.projectRef != null;
}
