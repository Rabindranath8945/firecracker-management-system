import type { SyncResult } from "../types/sync.types";
class SyncService {
  async sync(): Promise<SyncResult> {
    throw new Error(
      "Offline synchronization is paused pending Phase 19 migration. Queued records are preserved.",
    );
  }
}
export default new SyncService();
