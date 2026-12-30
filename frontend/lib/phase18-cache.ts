import { Capacitor } from "@capacitor/core";
import { useAuthStore } from "@/features/auth/store/auth.store";
import { getLocalWorkspaceSession } from "@/libs/offline/store/offline.session";

export async function cacheOnline(write: () => Promise<void>): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  const user = useAuthStore.getState().user;
  if (!user?.currentBusiness) return;
  try {
    const session = await getLocalWorkspaceSession();
    const active = useAuthStore.getState().user;
    if (
      !session ||
      session.userId !== user.id ||
      session.currentBusinessId !== user.currentBusiness ||
      active?.id !== user.id ||
      active.currentBusiness !== user.currentBusiness
    )
      return;
    await write();
  } catch (error) {
    console.warn(
      "Local cache unavailable; server operation already completed.",
      error,
    );
  }
}
