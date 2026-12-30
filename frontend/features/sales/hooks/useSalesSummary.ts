// hooks/useSalesSummary.ts

import { useQuery } from "@tanstack/react-query";

import { useAuthStore } from "@/features/auth/store/auth.store";
import SalesService from "../services/sales.service";

export function useSalesSummary() {
  const user = useAuthStore((s) => s.user);
  return useQuery({
    queryKey: ["sales-summary", user?.id, user?.currentBusiness],
    enabled: Boolean(user?.id && user.currentBusiness),
    staleTime: 0,
    refetchOnMount: "always",
    queryFn: SalesService.getSummary,
  });
}
