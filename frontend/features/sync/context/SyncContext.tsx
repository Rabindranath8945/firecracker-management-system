"use client";
import { createContext, useCallback, useContext, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { useAuthStore } from "@/features/auth/store/auth.store";
import syncService from "../services/sync.service";
import type { SyncState } from "../types/sync.types";
interface Value extends SyncState {
  syncNow: () => Promise<void>;
}
const Context = createContext<Value | undefined>(undefined);
const initial: SyncState = {
  status: "IDLE",
  pendingChanges: 0,
  lastSyncedAt: null,
  lastError: null,
};
export function SyncProvider({ children }: { children: React.ReactNode }) {
  const user = useAuthStore((s) => s.user);
  return (
    <Scoped key={JSON.stringify([user?.id, user?.currentBusiness])}>
      {children}
    </Scoped>
  );
}
function Scoped({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<SyncState>(initial);
  const syncNow = useCallback(async () => {
    if (!Capacitor.isNativePlatform() || !navigator.onLine) {
      setState((s) => ({ ...s, status: "OFFLINE" }));
      return;
    }
    setState((s) => ({ ...s, status: "SYNCING", lastError: null }));
    try {
      const r = await syncService.sync();
      setState((s) => ({
        ...s,
        status: r.success ? "SYNCED" : "ERROR",
        lastSyncedAt: r.success ? r.syncedAt : s.lastSyncedAt,
        lastError: r.success ? null : "Some snapshots were not downloaded.",
      }));
    } catch {
      setState((s) => ({
        ...s,
        status: "ERROR",
        lastError: "Unable to verify or download workspace.",
      }));
    }
  }, []);
  return (
    <Context.Provider value={{ ...state, syncNow }}>
      {children}
    </Context.Provider>
  );
}
export function useSync() {
  const context = useContext(Context);
  if (!context) throw new Error("SyncProvider required.");
  return context;
}
