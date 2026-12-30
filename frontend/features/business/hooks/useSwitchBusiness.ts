"use client";

import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import BusinessService from "../services/business.service";

import { useAuthStore } from "@/features/auth/store/auth.store";

import { useOfflineSessionStore } from "@/features/auth/store/offline-session.store";

export function useSwitchBusiness() {
  const router = useRouter();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      await queryClient.cancelQueries();
      return BusinessService.switchBusiness(id);
    },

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

      queryClient.clear();
      useOfflineSessionStore.getState().setOnline();

      window.location.replace("/dashboard");
    },
  });
}
