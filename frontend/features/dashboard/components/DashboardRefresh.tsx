"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

const THRESHOLD = 70;
export default function DashboardRefresh({
  children,
  refresh,
  busy,
  updatedAt,
  error,
  offline = false,
}: {
  children: ReactNode;
  refresh: () => Promise<void>;
  busy: boolean;
  updatedAt: number | null;
  error: string | null;
  offline?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const distance = useRef(0);
  const active = useRef(false);
  const [pull, setPull] = useState(0);

  useEffect(() => {
    const node = root.current;
    if (!node) return;
    const reset = () => {
      start.current = null;
      distance.current = 0;
      active.current = false;
      setPull(0);
    };
    const begin = (e: TouchEvent) => {
      reset();
      if (
        busy ||
        e.touches.length !== 1 ||
        (window.scrollY || document.documentElement.scrollTop || 0) > 2
      )
        return;
      const target = e.target;
      if (
        target instanceof Element &&
        target.closest(
          "button,a,input,textarea,select,[role=dialog],[contenteditable=true]",
        )
      )
        return;
      const touch = e.touches[0];
      if (touch) start.current = { x: touch.clientX, y: touch.clientY };
    };
    const move = (e: TouchEvent) => {
      if (!start.current || e.touches.length !== 1) return reset();
      const touch = e.touches[0];
      if (!touch) return reset();
      const dy = touch.clientY - start.current.y;
      const dx = Math.abs(touch.clientX - start.current.x);
      if (dy <= 0 || dx > dy || window.scrollY > 2) return reset();
      if (dy < 8) return;
      if (e.cancelable) e.preventDefault();
      active.current = true;
      distance.current = Math.min(100, dy * 0.55);
      setPull(distance.current);
    };
    const end = () => {
      const shouldRefresh =
        active.current && distance.current >= THRESHOLD && !busy;
      reset();
      if (shouldRefresh) void refresh();
    };
    node.addEventListener("touchstart", begin, { passive: true });
    node.addEventListener("touchmove", move, { passive: false });
    node.addEventListener("touchend", end);
    node.addEventListener("touchcancel", reset);
    return () => {
      node.removeEventListener("touchstart", begin);
      node.removeEventListener("touchmove", move);
      node.removeEventListener("touchend", end);
      node.removeEventListener("touchcancel", reset);
    };
  }, [busy, refresh]);

  return (
    <div ref={root} className="overscroll-y-contain">
      {pull > 0 && (
        <div
          className="flex items-center justify-center overflow-hidden text-sm text-sky-700"
          style={{ height: pull }}
        >
          <RefreshCw className="mr-2 h-4 w-4" />
          {pull >= THRESHOLD ? "Release to refresh" : "Pull to refresh"}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <div aria-live="polite" className="text-xs text-muted-foreground">
          {busy
            ? "Updating business data…"
            : offline
              ? "Last verified data"
              : "Dashboard"}
          {updatedAt !== null && (
            <div>
              Updated{" "}
              {new Date(updatedAt).toLocaleTimeString("en-IN", {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </div>
          )}
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => void refresh()}
        >
          <RefreshCw
            className={busy ? "mr-2 h-4 w-4 animate-spin" : "mr-2 h-4 w-4"}
          />
          {busy ? "Refreshing…" : "Refresh"}
        </Button>
      </div>
      {error && (
        <p
          role="status"
          className="mx-4 mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900"
        >
          {error}
        </p>
      )}
      {children}
    </div>
  );
}
