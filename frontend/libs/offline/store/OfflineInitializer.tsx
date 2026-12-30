"use client";

import { useEffect } from "react";
import { Capacitor } from "@capacitor/core";

import { useAuthStore } from "@/features/auth/store/auth.store";
import { useOfflineSessionStore } from "@/features/auth/store/offline-session.store";
import { initializeDatabase } from "../api/database";
import { initializeSyncManager } from "../sync/sync.manager";

interface OfflineInitializerProps {
  children: React.ReactNode;
}

export default function OfflineInitializer({
  children,
}: OfflineInitializerProps) {
  const user = useAuthStore((s) => s.user);
  const mode = useOfflineSessionStore((s) => s.mode);
  useEffect(() => {
    let cleanupSync: (() => void) | undefined;

    const initialize = async () => {
      try {
        if (
          !Capacitor.isNativePlatform() ||
          mode !== "online" ||
          !user?.currentBusiness ||
          !navigator.onLine
        ) {
          return;
        }

        // Initialize local database in the background.
        await initializeDatabase();
      } catch (error) {
        console.error("Offline initialization failed:", error);
      }
    };

    void initialize();

    return () => {
      cleanupSync?.();
    };
  }, [mode, user?.id, user?.currentBusiness]);

  // Do NOT block the entire application while SQLite initializes.
  return <>{children}</>;
}
