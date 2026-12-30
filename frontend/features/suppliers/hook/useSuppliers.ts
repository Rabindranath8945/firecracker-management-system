import { useQuery } from "@tanstack/react-query";
import { getSuppliers } from "../services/supplier.service";
import { useAuthStore } from "@/features/auth/store/auth.store";
export function useSuppliers() {
  const business = useAuthStore((s) => s.user?.currentBusiness);
  return useQuery({
    queryKey: ["suppliers", business],
    enabled: !!business,
    queryFn: async () => (await getSuppliers()).items.filter((s) => s.isActive),
  });
}
