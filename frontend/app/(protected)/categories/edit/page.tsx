"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";

import EditCategoryPage from "@/features/categories/category/pages/EditCategoryPage";
import CategoryService from "@/features/categories/category/services/category.service";

import type { Category } from "@/features/categories/category/types/category";

function CategoriesEditContent() {
  const searchParams = useSearchParams();

  const categoryId = searchParams.get("id") ?? "";

  const [category, setCategory] = useState<Category | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;

    async function loadCategory() {
      if (!categoryId) {
        setError("Category ID is missing.");
        setLoading(false);
        return;
      }

      try {
        setLoading(true);

        const result = await CategoryService.getCategory(categoryId);

        if (!mounted) return;

        setCategory(result);
      } catch (error) {
        console.error("Failed to load category:", error);

        if (!mounted) return;

        setError("Unable to load category.");
      } finally {
        if (mounted) {
          setLoading(false);
        }
      }
    }

    void loadCategory();

    return () => {
      mounted = false;
    };
  }, [categoryId]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="text-sm text-muted-foreground">Loading category...</div>
      </div>
    );
  }

  if (error || !category) {
    return (
      <div className="flex min-h-screen items-center justify-center px-6">
        <div className="text-center">
          <p className="text-sm text-red-500">
            {error ?? "Category not found."}
          </p>
        </div>
      </div>
    );
  }

  return (
    <EditCategoryPage
      categoryId={category.id}
      {...(category.snapshotRevision
        ? { snapshotRevision: category.snapshotRevision }
        : {})}
      defaultValues={{
        name: category.name,
        description: category.description ?? "",
        isActive: category.isActive,
      }}
    />
  );
}

export default function Page() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center">
          <div className="text-sm text-muted-foreground">
            Loading category...
          </div>
        </div>
      }
    >
      <CategoriesEditContent />
    </Suspense>
  );
}
