import { useOfflineSessionStore } from "@/features/auth/store/offline-session.store";
export function requireOnlineForm() {
  if (
    typeof window !== "undefined" &&
    (useOfflineSessionStore.getState().mode !== "online" || !navigator.onLine)
  )
    throw new Error(
      "Use the verified offline module to save a draft. Legacy offline writes are disabled.",
    );
}
