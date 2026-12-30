"use client";
import { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { useAuthStore } from "@/features/auth/store/auth.store";
import { useOfflineSessionStore } from "@/features/auth/store/offline-session.store";
import { captureScope, assertScope } from "@/libs/offline/v2/store";
import {
  pullWorkspace,
  testWritesEnabled,
  internalDraftsEnabled,
  processApproved,
} from "@/libs/offline/v2/engine";
const preference = (id: string, business: string) =>
  "onehub_sync2_auto_read:" + id + ":" + business;
const writePreference = (key: string) => key + ":approved";
const interval = 15 * 60 * 1000;
const lastRun = new Map<string, number>();
const eventName = "onehub:sync2-auto-read";
export function AutoSnapshotRefresh() {
  const user = useAuthStore((s) => s.user);
  const mode = useOfflineSessionStore((s) => s.mode);
  useEffect(() => {
    if (
      mode !== "online" ||
      !Capacitor.isNativePlatform() ||
      !(testWritesEnabled() || internalDraftsEnabled()) ||
      !user?.currentBusiness ||
      user.role !== "OWNER" ||
      user.appLockEnabled ||
      !user.isActive
    )
      return;
    const key = preference(user.id, user.currentBusiness);
    let alive = true,
      running = false;
    async function run() {
      if (!alive || running || !navigator.onLine || document.visibilityState !== "visible") return;
      let read = false,
        write = false;
      try {
        read = (localStorage.getItem(key) ?? (internalDraftsEnabled() ? "true" : "false")) === "true";
        write = testWritesEnabled() && localStorage.getItem(writePreference(key)) === "true";
        if (!read && !write) return;
      } catch {
        return;
      }
      const now = Date.now(),
        last = lastRun.get(key);
      if (last !== undefined && now - last < interval) return;
      running = true;
      lastRun.set(key, now);
      try {
        const scope = captureScope();
        if (write) {
          const result = await processApproved(
            scope,
            () =>
              alive && testWritesEnabled() && localStorage.getItem(writePreference(key)) === "true",
          );
          assertScope(scope, true);
          if (alive)
            window.dispatchEvent(
              new CustomEvent("onehub:sync2-refresh", {
                detail:
                  "Approved queue: " +
                  result.status +
                  "; confirmed " +
                  result.completed +
                  ".",
              }),
            );
        }
        if (!read || !alive || (localStorage.getItem(key) ?? (internalDraftsEnabled() ? "true" : "false")) !== "true") return;
        const rows = await pullWorkspace(scope);
        assertScope(scope, true);
        if (alive)
          window.dispatchEvent(
            new CustomEvent("onehub:sync2-refresh", {
              detail: rows.every((x) => x.state === "COMPLETE")
                ? "Automatic read-only download complete."
                : "Automatic download partial; review snapshots.",
            }),
          );
      } catch {
        if (alive)
          window.dispatchEvent(
            new CustomEvent("onehub:sync2-refresh", {
              detail:
                "Automatic queue or snapshot refresh did not complete; use manual review.",
            }),
          );
      } finally {
        running = false;
      }
    }
    void run();
    const trigger = () => void run();
    window.addEventListener("online", trigger);
    window.addEventListener(eventName, trigger);
    document.addEventListener("visibilitychange", trigger);
    const timer = window.setInterval(trigger, interval);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", trigger);
      window.removeEventListener("online", trigger);
      window.removeEventListener(eventName, trigger);
    };
  }, [
    mode,
    user?.id,
    user?.currentBusiness,
    user?.role,
    user?.isActive,
    user?.appLockEnabled,
  ]);
  return null;
}
export function AutoSnapshotPreference() {
  const user = useAuthStore((s) => s.user);
  const [enabled, setEnabled] = useState(false),
    [autoApproved, setAutoApproved] = useState(false),
    [native, setNative] = useState(false),
    [status, setStatus] = useState("");
  const key = user?.currentBusiness
    ? preference(user.id, user.currentBusiness)
    : "";
  useEffect(() => {
    setNative(Capacitor.isNativePlatform());
    setStatus("");
    try {
      setEnabled(!!key && (localStorage.getItem(key) ?? (internalDraftsEnabled() ? "true" : "false")) === "true");
      setAutoApproved(
        !!key && localStorage.getItem(writePreference(key)) === "true",
      );
    } catch {
      setEnabled(false);
      setAutoApproved(false);
    }
    const listener = (e: Event) =>
      setStatus(String((e as CustomEvent).detail ?? ""));
    window.addEventListener("onehub:sync2-refresh", listener);
    return () => window.removeEventListener("onehub:sync2-refresh", listener);
  }, [key]);
  if (
    !native ||
    !key ||
    !(testWritesEnabled() || internalDraftsEnabled()) ||
    user?.role !== "OWNER" ||
    !user.isActive ||
    user.appLockEnabled
  )
    return null;
  return (
    <div className="space-y-1 rounded-lg border p-3 text-sm">
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => {
            const checked = e.target.checked;
            try {
              localStorage.setItem(key, String(checked));
              setEnabled(checked);
              window.dispatchEvent(new Event(eventName));
            } catch {
              setStatus("Preference could not be stored.");
            }
          }}
        />
        Automatically download verified snapshots when online
      </label>
      <p className="text-xs text-muted-foreground">
        Runs on verified online entry or reconnect, throttled to once per 15
        minutes per open app. Never uploads drafts, retries payments, or changes
        server data.
      </p>
      {testWritesEnabled() && <>
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          checked={autoApproved}
          onChange={(e) => {
            const checked = e.target.checked;
            if (
              checked &&
              !window.confirm(
                "Enable automatic receipt checks and submission of individually approved READY requests on the LOCAL test backend?",
              )
            )
              return;
            try {
              localStorage.setItem(writePreference(key), String(checked));
              setAutoApproved(checked);
              window.dispatchEvent(new Event(eventName));
            } catch {
              setStatus("Preference could not be stored.");
            }
          }}
        />
        Automatically process approved local test requests on reconnect
      </label>
      <p className="text-xs text-muted-foreground">
        Never sends unapproved drafts or retries uncertain requests
        automatically. Stops on unconfirmed receipt, conflict or failure. Same
        15 minute throttle applies.
      </p>
      </>}
      {status && <p role="status">{status}</p>}
    </div>
  );
}
