"use client";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { useAuthStore } from "@/features/auth/store/auth.store";
import notificationService from "../services/notification.service";
import type { Notification } from "../types/notification.types";
interface Value {
  notifications: Notification[];
  unreadCount: number;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  markAsRead: (id: string) => Promise<void>;
  markAllAsRead: () => Promise<void>;
  deleteNotification: (id: string) => Promise<void>;
}
const Context = createContext<Value | undefined>(undefined);
const identity = () => {
  const u = useAuthStore.getState().user;
  return u ? JSON.stringify([u.id, u.currentBusiness]) : "";
};
export function NotificationProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = useAuthStore((s) => s.user);
  const key = user ? JSON.stringify([user.id, user.currentBusiness]) : "";
  const [snapshot, setSnapshot] = useState<{
    key: string;
    rows: Notification[];
    count: number;
  }>({ key: "", rows: [], count: 0 });
  const [loading, setLoading] = useState(false),
    [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    if (!key) {
      setSnapshot({ key: "", rows: [], count: 0 });
      return;
    }
    const current = () => identity() === key && generation.current === request;
    setLoading(true);
    setError(null);
    try {
      const [rows, count] = await Promise.all([
        notificationService.getLatest(20),
        notificationService.getUnreadCount(),
      ]);
      if (current()) setSnapshot({ key, rows, count });
    } catch {
      if (current()) {
        setSnapshot({ key, rows: [], count: 0 });
        setError("Unable to load notifications.");
      }
    } finally {
      if (current()) setLoading(false);
    }
  }, [key]);
  useEffect(() => {
    localStorage.removeItem("erp_notifications_cache");
    void refresh();
    const interval = window.setInterval(() => {
      if (navigator.onLine) void refresh();
    }, 30000);
    window.addEventListener("online", refresh);
    return () => {
      generation.current++;
      window.clearInterval(interval);
      window.removeEventListener("online", refresh);
    };
  }, [refresh]);
  const markAsRead = useCallback(
    async (id: string) => {
      try {
        if (identity() !== key || !key) return;
        await notificationService.markRead(id);
        if (identity() === key) await refresh();
      } catch {
        if (identity() === key)
          setError("Unable to mark notification as read.");
      }
    },
    [key, refresh],
  );
  const markAllAsRead = useCallback(async () => {
    try {
      if (identity() !== key || !key) return;
      await notificationService.markAllRead();
      if (identity() === key) await refresh();
    } catch {
      if (identity() === key) setError("Unable to mark notifications as read.");
    }
  }, [key, refresh]);
  const deleteNotification = useCallback(async (_id: string) => {
    setError("Individual notification deletion is not supported.");
  }, []);
  return (
    <Context.Provider
      value={{
        notifications: snapshot.key === key ? snapshot.rows : [],
        unreadCount: snapshot.key === key ? snapshot.count : 0,
        loading,
        error,
        refresh,
        markAsRead,
        markAllAsRead,
        deleteNotification,
      }}
    >
      {children}
    </Context.Provider>
  );
}
export function useNotifications() {
  const context = useContext(Context);
  if (!context) throw new Error("NotificationProvider required.");
  return context;
}
