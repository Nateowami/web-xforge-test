import { MemoryOfflineStore } from './memory-offline-store';
import {
  createDeletionFileData,
  createStorageFileData,
  createUploadFileData,
  FileType
} from './models/file-offline-data';
import { RealtimeOfflineData } from './models/realtime-offline-data';
import { UserDoc } from './models/user-doc';
import { hasUnsentOfflineChanges } from './offline-changes';
import { TypeRegistry } from './type-registry';

describe('hasUnsentOfflineChanges', () => {
  let offlineStore: MemoryOfflineStore;
  const typeRegistry = new TypeRegistry([UserDoc], [FileType.Audio], []);

  beforeEach(() => {
    offlineStore = new MemoryOfflineStore();
  });

  function addUserDoc(offlineData: RealtimeOfflineData): void {
    offlineStore.addData(UserDoc.COLLECTION, offlineData);
  }

  it('is false when the store holds only saved data', async () => {
    addUserDoc({ id: 'user01', v: 1, data: {}, type: 'json0', pendingOps: [] });
    offlineStore.addData(FileType.Audio, createStorageFileData('questions', 'audio01', '/audio.mp3', new Blob()));
    expect(await hasUnsentOfflineChanges(offlineStore, typeRegistry)).toBe(false);
  });

  it('is true for a doc with pending ops', async () => {
    addUserDoc({ id: 'user01', v: 1, data: {}, type: 'json0', pendingOps: [{ op: [] }] });
    expect(await hasUnsentOfflineChanges(offlineStore, typeRegistry)).toBe(true);
  });

  it('is true for a doc created offline', async () => {
    addUserDoc({ id: 'user01', data: {}, type: 'json0', pendingOps: [] });
    expect(await hasUnsentOfflineChanges(offlineStore, typeRegistry)).toBe(true);
  });

  it('is true for a file that has not been uploaded', async () => {
    offlineStore.addData(
      FileType.Audio,
      createUploadFileData('questions', 'audio01', 'project01', 'question01', new Blob(), 'audio.mp3')
    );
    expect(await hasUnsentOfflineChanges(offlineStore, typeRegistry)).toBe(true);
  });

  it('is true for a file deletion that has not been sent', async () => {
    offlineStore.addData(FileType.Audio, createDeletionFileData('questions', 'audio01', 'project01', 'user01'));
    expect(await hasUnsentOfflineChanges(offlineStore, typeRegistry)).toBe(true);
  });
});
