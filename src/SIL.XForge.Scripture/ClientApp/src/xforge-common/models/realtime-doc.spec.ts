import { RealtimeService } from 'xforge-common/realtime.service';
import { MemoryOfflineStore } from '../memory-offline-store';
import { MemoryRealtimeDocAdapter } from '../memory-realtime-remote-store';
import { JsonRealtimeDoc } from './json-realtime-doc';
import { RealtimeOfflineData } from './realtime-offline-data';

interface TestData {
  name: string;
}

class TestDoc extends JsonRealtimeDoc<TestData> {
  static readonly COLLECTION = 'tests';
  static readonly INDEX_PATHS = [];
}

/** An adapter that keeps submitted ops pending until the test acknowledges them, as the server would. */
class AckingDocAdapter extends MemoryRealtimeDocAdapter {
  private acks: (() => void)[] = [];

  override submitOp(op: any, source?: any): Promise<void> {
    void super.submitOp(op, source);
    // The base class applies the op and increments the version immediately, but the version should only change on ack
    this.version--;
    this.pendingOps.push({ op });
    return new Promise<void>(resolve => this.acks.push(resolve));
  }

  ack(): void {
    this.pendingOps.length = 0;
    this.version++;
    this.acks.shift()!();
  }
}

describe('RealtimeDoc', () => {
  it('clears the stored pending ops when an op is acknowledged on a doc that is not subscribed', async () => {
    const offlineStore = new MemoryOfflineStore();
    const realtimeService = {
      offlineStore,
      onLocalDocUpdate: () => Promise.resolve()
    } as unknown as RealtimeService;
    const adapter = new AckingDocAdapter(TestDoc.COLLECTION, 'doc01', { name: 'old' }, undefined, 1);
    const doc = new TestDoc(realtimeService, adapter);
    expect(doc.subscribed).toBe(false);

    await doc.submitJson0Op(op => op.set<string>(d => d.name, 'new'));
    let stored = offlineStore.getData<RealtimeOfflineData>(TestDoc.COLLECTION, 'doc01')!;
    expect(stored.pendingOps.length).toBe(1);
    expect(stored.v).toBe(1);

    adapter.ack();
    await new Promise(resolve => setTimeout(resolve));

    stored = offlineStore.getData<RealtimeOfflineData>(TestDoc.COLLECTION, 'doc01')!;
    expect(stored.pendingOps).toEqual([]);
    expect(stored.v).toBe(2);
    expect(stored.data).toEqual({ name: 'new' });
  });
});
