import type {
  SYNC_ENTITIES,
  SYNC_OPERATIONS,
} from "../constants/sync.constants.js";

export type SyncEntity = (typeof SYNC_ENTITIES)[number];
export type SyncOperation = (typeof SYNC_OPERATIONS)[number];

export interface SyncRequest {
  businessId: string;
  changes: SyncChange[];
}
export interface SyncChange {
  id: string;
  entity: SyncEntity;
  operation: SyncOperation;
  data: Record<string, unknown>;
  createdAt: string;
}
export interface SyncResult {
  success: boolean;
  syncedCount: number;
  failedCount: number;
  // Push acknowledgements are not a pull watermark.
  syncedAt: null;
  processedAt: string;
  conflicts: SyncConflict[];
  acknowledgements: SyncAcknowledgement[];
}
export interface SyncConflict {
  id: string;
  entity: SyncEntity;
  code:
    | "PERMISSION_DENIED"
    | "UNSUPPORTED_ENTITY"
    | "PENDING_IMPLEMENTATION"
    | "VALIDATION_FAILED"
    | "IDEMPOTENCY_CONFLICT"
    | "CONFLICT"
    | "RETRY_REQUIRED"
    | "NOT_READY";
  reason: string;
  action?: string; // Advisory recovery action, never an automatic mutation.
}

export interface SyncAcknowledgement {
  id: string;
  entity: SyncEntity;
  serverId: string;
  status: "APPLIED" | "REPLAYED";
  committedAt: string;
  revision?: string; // Opaque committed master record revision; old receipts may omit it.
}
