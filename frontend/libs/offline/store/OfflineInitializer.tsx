"use client";

import { useEffect } from "react";
import { Capacitor } from "@capacitor/core";

import { initializeDatabase } from "../api/database";
import { initializeSyncManager } from "../sync/sync.manager";

interface OfflineInitializerProps {
  children: React.ReactNode;
}

export default function OfflineInitializer({
  children,
}: OfflineInitializerProps) {
  useEffect(() => {
    let cleanupSync: (() => void) | undefined;

    const initialize = async () => {
      try {
        if (!Capacitor.isNativePlatform()) {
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
  }, []);

  // Do NOT block the entire application while SQLite initializes.
  return <>{children}</>;
}
