"use client";

import { useRouter } from "next/navigation";
import { useMutation } from "@tanstack/react-query";

import BusinessService from "../services/business.service";

import { useAuthStore } from "@/features/auth/store/auth.store";

import { useOfflineSessionStore } from "@/features/auth/store/offline-session.store";

export function useSwitchBusiness() {
  const router = useRouter();

  return useMutation({
    mutationFn: (id: string) => BusinessService.switchBusiness(id),

    onSuccess: (business) => {
      const store = useAuthStore.getState();

      if (!store.user) {
        router.replace("/");
        return;
      }

      store.setUser({
        ...store.user,

        currentBusiness: business.id,
      });

      useOfflineSessionStore.getState().setOnline();

      router.replace("/dashboard");
    },
  });
}
