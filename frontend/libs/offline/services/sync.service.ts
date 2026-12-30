// Never dispatch legacy CRUD requests: no durable receipt or canonical revision.
export async function syncPendingItems(): Promise<void> {
  throw new Error(
    "Legacy queue is quarantined. Review entries before migration; no replay performed.",
  );
}
