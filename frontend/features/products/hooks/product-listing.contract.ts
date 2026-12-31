import type { Product, ProductListResponse } from "../types/product.types";

export const PRODUCT_PAGE_SIZE = 20;

export function checkProductPage(
  value: ProductListResponse,
  expectedPage: number,
  expectedLimit = PRODUCT_PAGE_SIZE,
): ProductListResponse {
  const p = value?.pagination;
  if (
    !Array.isArray(value?.items) ||
    !p ||
    p.page !== expectedPage ||
    p.limit !== expectedLimit ||
    !Number.isSafeInteger(p.total) ||
    p.total < 0 ||
    !Number.isSafeInteger(p.totalPages) ||
    p.totalPages < 0 ||
    typeof p.hasNextPage !== "boolean" ||
    p.hasNextPage !== p.page < p.totalPages ||
    value.items.length > expectedLimit ||
    (p.hasNextPage && value.items.length === 0) ||
    value.items.some(
      (item) => !item || typeof item._id !== "string" || !item._id,
    )
  ) {
    throw new Error("Invalid product pagination response.");
  }
  return value;
}

export function nextProductPage(last: ProductListResponse): number | undefined {
  return last.pagination.hasNextPage ? last.pagination.page + 1 : undefined;
}

// Maintain server ordering across pages; overlapping IDs from concurrent changes
// never create duplicate list cards.
export function mergeProductPages(
  pages: readonly ProductListResponse[],
): Product[] {
  const byId = new Map<string, Product>();
  for (const page of pages) {
    for (const product of page.items) byId.set(product._id, product);
  }
  return [...byId.values()];
}
