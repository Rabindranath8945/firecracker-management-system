"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { scanBarcode } from "@/lib/barcode";
import { useProductListing } from "../hooks/useProductlisting";
import { useProductFilters } from "../hooks/useProductFilters";
import { useDeleteProduct } from "../hooks/useDeleteProduct";

import FloatingActionButton from "@/components/common/shared/button/FloatingActionButton";
import ProductHeader from "../components/header/ProductHeader";
import ProductSearchBar from "../components/header/ProductSearchBar";
import ProductQuickActions from "../components/header/ProductQuickActions";
import ProductStats from "../components/header/ProductStats";
import ProductList from "../components/list/ProductList";
import DeleteConfirmDialog from "@/components/common/shared/dialogs/DeleteConfirmDialog";

import type { Product } from "../types/product.types";
import FilterSheet from "../components/filter/FilterSheet";
import CategorySheet from "../components/filter/CategorySheet";
import PageContainer from "@/features/shared/ui/layout/PageContainer";

export default function ProductsPage() {
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);

  const [deleteOpen, setDeleteOpen] = useState(false);

  const { mutate: deleteProduct, isPending } = useDeleteProduct();

  const [isScanning, setIsScanning] = useState(false);

  const handleScan = async () => {
    try {
      setIsScanning(true);

      const barcode = await scanBarcode();

      if (barcode) {
        setSearch(barcode);
      }
    } finally {
      setIsScanning(false);
    }
  };

  function handleDelete(product: Product) {
    setSelectedProduct(product);
    setDeleteOpen(true);
  }

  function handleConfirmDelete() {
    if (!selectedProduct) return;

    deleteProduct(selectedProduct._id, {
      onSuccess: () => {
        setDeleteOpen(false);
        setSelectedProduct(null);
      },
    });
  }

  const {
    search,
    setSearch: updateSearch,

    category,
    setCategory: updateCategory,

    stockFilter,
    setStockFilter: updateStockFilter,

    sortBy,
    setSortBy: updateSortBy,
  } = useProductFilters();

  // A new search/filter starts a new list, even when returning to an old filter.
  const [filterRevision, setFilterRevision] = useState(0);
  const changeFilter = (
    value: string,
    current: string,
    update: (value: string) => void,
  ) => {
    if (value === current) return;
    update(value);
    setFilterRevision((revision) => revision + 1);
  };

  const setSearch = (value: string) =>
    changeFilter(value, search, updateSearch);
  const setCategory = (value: string) =>
    changeFilter(value, category, updateCategory);
  const setStockFilter = (value: string) =>
    changeFilter(value, stockFilter, updateStockFilter);
  const setSortBy = (value: string) =>
    changeFilter(value, sortBy, updateSortBy);

  const {
    products,
    online,
    stats,
    statsError,
    retryStats,
    total,
    isLoading,
    isFetching,
    isFetchingNextPage,
    hasNextPage,
    error,
    nextPageError,
    retry,
    loadMore,
  } = useProductListing({
    search,
    category,
    stockFilter,
    sortBy,
    filterRevision,
  });

  const [filterOpen, setFilterOpen] = useState(false);

  const [categoryOpen, setCategoryOpen] = useState(false);

  return (
    <>
      <PageContainer className="space-y-6 px-4 pt-8 pb-28">
        <ProductHeader totalProducts={stats?.total ?? total ?? 0} />

        <ProductSearchBar
          value={search}
          onChange={setSearch}
          onScan={handleScan}
          scanning={isScanning}
        />

        <ProductQuickActions
          onFilterClick={() => setFilterOpen(true)}
          onCategoryClick={() => setCategoryOpen(true)}
        />

        {stats ? (
          <>
            {!online && (
              <p className="text-sm text-muted-foreground">
                Cached inventory summary · downloaded records only
              </p>
            )}
            <ProductStats stats={stats} />
            {statsError && (
              <div
                className="flex items-center justify-between gap-3 text-sm text-muted-foreground"
                role="status"
              >
                <span>Summary could not refresh.</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={retryStats}
                >
                  Retry
                </Button>
              </div>
            )}
          </>
        ) : (
          <div
            className="rounded-2xl border bg-card p-4 text-sm text-muted-foreground"
            role="status"
          >
            {statsError ? (
              <div className="flex items-center justify-between gap-3">
                <span>Inventory summary unavailable.</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={retryStats}
                >
                  Retry
                </Button>
              </div>
            ) : (
              "Loading inventory summary..."
            )}
          </div>
        )}

        {error && products.length === 0 ? (
          <div
            className="space-y-3 rounded-2xl border bg-card p-5 text-center"
            role="alert"
          >
            <p className="text-sm text-muted-foreground">
              Unable to load products.
            </p>
            <Button
              type="button"
              variant="outline"
              onClick={retry}
              disabled={isFetching}
            >
              Retry
            </Button>
          </div>
        ) : (
          <ProductList
            loading={isLoading}
            products={products}
            onDelete={handleDelete}
          />
        )}

        {total !== null && !isLoading && (
          <div className="space-y-3 rounded-2xl border bg-card p-4 text-center">
            <p className="text-sm text-muted-foreground" aria-live="polite">
              Showing {products.length.toLocaleString("en-IN")} of{" "}
              {total.toLocaleString("en-IN")} products
            </p>

            {nextPageError && (
              <p className="text-sm text-destructive" role="alert">
                Unable to load more products. Try again.
              </p>
            )}

            {error && !nextPageError && products.length > 0 && (
              <div className="space-y-2">
                <p className="text-sm text-destructive" role="alert">
                  Unable to refresh products. Showing the last loaded list.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  onClick={retry}
                  disabled={isFetching}
                >
                  Retry refresh
                </Button>
              </div>
            )}

            {hasNextPage && (
              <Button
                type="button"
                variant="outline"
                className="h-12 w-full rounded-2xl"
                onClick={loadMore}
                disabled={isFetching}
              >
                {isFetchingNextPage
                  ? "Loading more products..."
                  : "Load More Products"}
              </Button>
            )}

            {!hasNextPage &&
              products.length > 0 &&
              products.length !== total && (
                <div className="space-y-2" role="status">
                  <p className="text-sm text-muted-foreground">
                    Inventory changed while loading. Refresh to verify the
                    current list.
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={retry}
                    disabled={isFetching}
                  >
                    Refresh list
                  </Button>
                </div>
              )}
          </div>
        )}
      </PageContainer>

      <FilterSheet
        open={filterOpen}
        onOpenChange={setFilterOpen}
        stockFilter={stockFilter}
        onStockFilterChange={setStockFilter}
        sortBy={sortBy}
        onSortChange={setSortBy}
      />

      <CategorySheet
        open={categoryOpen}
        onOpenChange={setCategoryOpen}
        value={category}
        onSelect={setCategory}
      />

      <FloatingActionButton href="/products/new" label="Add Product" />
      <DeleteConfirmDialog
        open={deleteOpen}
        loading={isPending}
        title="Delete Product"
        description={
          selectedProduct
            ? `Are you sure you want to delete "${selectedProduct.name}"? This action can be restored only by reactivating the product.`
            : ""
        }
        confirmText="Delete"
        onConfirm={handleConfirmDelete}
        onOpenChange={setDeleteOpen}
      />
    </>
  );
}
