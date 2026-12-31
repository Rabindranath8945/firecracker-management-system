"use client";

import { useMemo, useSyncExternalStore } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useAuthStore } from "@/features/auth/store/auth.store";
import ProductService from "../services/product.service";
import api from "@/lib/api";
import {
  checkProductPage,
  mergeProductPages,
  nextProductPage,
  PRODUCT_PAGE_SIZE,
} from "./product-listing.contract";

interface ProductListingParams {
  search: string;
  category: string;
  stockFilter: string;
  sortBy: string;
  filterRevision: number;
}

function subscribeOnline(notify: () => void) {
  window.addEventListener("online", notify);
  window.addEventListener("offline", notify);
  return () => {
    window.removeEventListener("online", notify);
    window.removeEventListener("offline", notify);
  };
}

export function useProductListing({
  search,
  category,
  stockFilter,
  sortBy,
  filterRevision,
}: ProductListingParams) {
  const userId = useAuthStore((state) => state.user?.id);
  const businessId = useAuthStore((state) => state.user?.currentBusiness);
  const ready = Boolean(userId && businessId);
  const online = useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );

  // Keep previous workspace/search pages out of the current list. Retain the
  // ["products"] prefix for existing mutation invalidation.
  const listing = useInfiniteQuery({
    queryKey: [
      "products",
      "load-more",
      userId,
      businessId,
      online,
      search,
      category,
      stockFilter,
      sortBy,
      filterRevision,
    ],
    enabled: ready,
    networkMode: "always",
    initialPageParam: 1,
    queryFn: async ({ pageParam }) =>
      checkProductPage(
        await ProductService.getProducts({
          search,
          category,
          stockFilter,
          sortBy,
          page: pageParam,
          limit: PRODUCT_PAGE_SIZE,
        }),
        pageParam,
      ),
    getNextPageParam: nextProductPage,
    // A search/filter revision is only used while this list is visible.
    gcTime: 0,
  });

  // Use server totals, not the 20 products currently visible. All four counts
  // describe the current workspace, independent of the list filter.
  const summary = useQuery({
    queryKey: ["products", "stock-summary", userId, businessId, online],
    enabled: ready,
    networkMode: "always",
    staleTime: 30_000,
    queryFn: async ({ signal }) => {
      const count = async (stock: string) => {
        // Count-only online reads deliberately bypass the legacy product cache.
        // Offline counts are limited to downloaded records.
        const result = online
          ? (
              await api.get("/products", {
                params: {
                  page: 1,
                  limit: 1,
                  ...(stock === "ALL" ? {} : { stock }),
                },
                signal,
              })
            ).data.data
          : await ProductService.getProducts({
              stockFilter: stock,
              page: 1,
              limit: 1,
            });
        return checkProductPage(result, 1, 1).pagination.total;
      };
      const [total, inStock, lowStock, outOfStock] = await Promise.all([
        count("ALL"),
        count("IN_STOCK"),
        count("LOW_STOCK"),
        count("OUT_OF_STOCK"),
      ]);
      return { total, inStock, lowStock, outOfStock };
    },
  });

  const products = useMemo(
    () => mergeProductPages(listing.data?.pages ?? []),
    [listing.data],
  );
  const pages = listing.data?.pages;
  const total = pages?.[pages.length - 1]?.pagination.total ?? null;

  return {
    products,
    total,
    online,
    stats: summary.data,
    statsError: summary.isError,
    retryStats: () => {
      if (ready) void summary.refetch();
    },
    isLoading: listing.isPending,
    isFetching: listing.isFetching,
    isFetchingNextPage: listing.isFetchingNextPage,
    hasNextPage: listing.hasNextPage,
    error: listing.error,
    nextPageError: listing.isFetchNextPageError,
    retry: () => {
      if (ready) void listing.refetch();
    },
    loadMore: () => {
      if (ready && listing.hasNextPage && !listing.isFetching) {
        // Suppress overlapping taps before React has re-rendered the button.
        void listing.fetchNextPage({ cancelRefetch: false });
      }
    },
  };
}
