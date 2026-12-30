// User-initiated synchronization only until local/device acceptance.
// Do not replay any legacy entries automatically on reconnect.
export function initializeSyncManager(): () => void {
  return () => {};
}
