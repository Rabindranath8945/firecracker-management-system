"use client";
import { App } from "@capacitor/app";
import { Capacitor, type PluginListenerHandle } from "@capacitor/core";
import { useEffect, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useAuthStore } from "@/features/auth/store/auth.store";
import { useOfflineSessionStore } from "@/features/auth/store/offline-session.store";
import { fallbackBack, isWorkspaceRoute } from "@/lib/back-policy";

export default function NativeBackNavigation() {
  const router = useRouter(),
    pathname = usePathname(),
    query = useSearchParams().toString();
  const user = useAuthStore((s) => s.user),
    authenticated = useAuthStore((s) => s.isAuthenticated);
  const mode = useOfflineSessionStore((s) => s.mode);
  const verified =
    authenticated &&
    !!user?.isActive &&
    !user.appLockEnabled &&
    mode !== "unverified";
  const scope = JSON.stringify([user?.id, user?.currentBusiness, verified]);
  const current = pathname + (query ? "?" + query : "");
  const state = useRef({ scope, paths: [] as string[], current, verified });
  useEffect(() => {
    const s = state.current;
    if (s.scope !== scope) {
      s.scope = scope;
      s.paths = [];
    }
    s.current = current;
    s.verified = verified;
    if (verified && isWorkspaceRoute(current) && s.paths.at(-1) !== current) {
      if (current.split("?")[0]?.replace(/\/$/, "") === "/sales/print") {
        while (
          s.paths.length &&
          /^\/sales\/(?:payment|review|new)(?:[/?]|$)/.test(
            s.paths.at(-1) ?? "",
          )
        )
          s.paths.pop();
      }
      const previous = s.paths.at(-1) ?? "";
      if (
        current.split("?")[0]?.replace(/\/$/, "") === "/sales/view" &&
        previous.split("?")[0]?.replace(/\/$/, "") === "/sales/print" &&
        new URLSearchParams(current.split("?")[1] ?? "").get("id") ===
          new URLSearchParams(previous.split("?")[1] ?? "").get("id")
      )
        s.paths.pop();
      if (s.paths.at(-1) !== current) s.paths.push(current);
      if (s.paths.length > 80) s.paths.shift();
    }
    if (!verified || !isWorkspaceRoute(current)) s.paths = [];
  }, [current, scope, verified]);
  useEffect(() => {
    if (Capacitor.getPlatform() !== "android") return;
    let disposed = false,
      handle: PluginListenerHandle | undefined,
      last = 0;
    void App.addListener("backButton", () => {
      if (Date.now() - last < 350) return;
      last = Date.now();
      const dialog = document.querySelector(
        '[role="dialog"][data-state="open"],[role="alertdialog"][data-state="open"]',
      );
      if (dialog) {
        (document.activeElement ?? dialog).dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Escape",
            code: "Escape",
            bubbles: true,
          }),
        );
        return;
      }
      const focused = document.activeElement;
      if (
        focused instanceof HTMLElement &&
        focused.matches("input,textarea,[contenteditable=true]")
      ) {
        focused.blur();
        return;
      }
      const s = state.current;
      const auth = useAuthStore.getState(),
        offline = useOfflineSessionStore.getState();
      const valid =
        auth.isAuthenticated &&
        !!auth.user?.isActive &&
        !auth.user.appLockEnabled &&
        offline.mode !== "unverified";
      if (
        JSON.stringify([auth.user?.id, auth.user?.currentBusiness, valid]) !==
        s.scope
      ) {
        s.paths = [];
        router.replace("/");
        return;
      }
      if (s.paths.at(-1) === s.current) s.paths.pop();
      if (
        valid &&
        s.current.split("?")[0]?.replace(/\/$/, "") === "/sales/print"
      ) {
        const id = new URLSearchParams(s.current.split("?")[1] ?? "").get("id");
        if (id && /^[a-f0-9]{24}$/i.test(id)) {
          const detail = "/sales/view?id=" + encodeURIComponent(id);
          // The paid order is final. Do not navigate back into its checkout form.
          while (
            s.paths.length &&
            /^\/sales\/(?:payment|review|new)(?:[/?]|$)/.test(
              s.paths.at(-1) ?? "",
            )
          )
            s.paths.pop();
          if (s.paths.at(-1) === detail) s.paths.pop();
          router.replace(detail);
          return;
        }
      }
      const target = valid
        ? (s.paths.at(-1) ?? fallbackBack(s.current, true))
        : fallbackBack(s.current, false);
      if (target && target !== s.current) {
        if (
          valid &&
          /\/(new|edit|review|payment)(\?|$)/.test(s.current) &&
          !window.confirm("Go back? Unsaved form changes may be lost.")
        ) {
          s.paths.push(s.current);
          return;
        }
        router.replace(target);
      }
    })
      .then((h) => {
        if (disposed) void h.remove();
        else handle = h;
      })
      .catch(() => console.error("Android back listener unavailable."));
    return () => {
      disposed = true;
      if (handle) void handle.remove();
    };
  }, [router]);
  return null;
}
