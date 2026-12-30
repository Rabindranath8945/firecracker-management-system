import { cacheOnline } from "@/lib/phase18-cache";
import api from "@/lib/api";
import { collectPages } from "@/lib/phase18-pages";

import type { Category } from "../types/category";

import {
  deleteCategory as deleteOfflineCategory,
  saveCategories,
} from "@/libs/offline/store/offline.storage";

import {
  taxonomyOfflineMode,
  readCategories,
} from "@/libs/offline/v2/taxonomy-client";

/* -------------------------------------------------------------------------- */
/* DTO                                                                        */
/* -------------------------------------------------------------------------- */

export interface CreateCategoryDto {
  name: string;
  description?: string;
  icon?: string;
  color?: string;
  isActive?: boolean;
}

export interface UpdateCategoryDto {
  name?: string;
  description?: string;
  icon?: string;
  color?: string;
  isActive?: boolean;
}

/* -------------------------------------------------------------------------- */
/* BACKEND TYPES                                                              */
/* -------------------------------------------------------------------------- */

interface BackendCategory extends Omit<Category, "id"> {
  _id?: string;
  id?: string;
}

interface CategoryListResponse {
  success: boolean;
  message: string;
  data: {
    items: BackendCategory[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

interface CategoryResponse {
  success: boolean;
  message: string;
  data: BackendCategory;
}

/* -------------------------------------------------------------------------- */
/* NORMALIZER                                                                 */
/* -------------------------------------------------------------------------- */

function normalizeCategory(category: BackendCategory): Category {
  return {
    ...category,
    id: category.id ?? category._id ?? "",
    productCount: Number(category.productCount ?? 0),
  };
}

function onlineWrite() {
  if (taxonomyOfflineMode())
    throw new Error("Use the verified offline category draft form.");
}
class CategoryService {
  async getCategories(): Promise<Category[]> {
    if (taxonomyOfflineMode()) return readCategories();
    const rows = await collectPages(
      async (page) =>
        (
          await api.get<CategoryListResponse>("/categories", {
            params: { page, limit: 100 },
          })
        ).data.data,
    );
    const categories = rows.map(normalizeCategory);
    await cacheOnline(() => saveCategories(categories));
    return categories;
  }
  async getCategory(id: string): Promise<Category> {
    if (taxonomyOfflineMode()) {
      const row = (await readCategories()).find((r) => r.id === id);
      if (!row) throw new Error("Category not available in verified snapshot.");
      return row;
    }
    const row = normalizeCategory(
      (await api.get<CategoryResponse>(`/categories/${id}`)).data.data,
    );
    await cacheOnline(() => saveCategories([row]));
    return row;
  }
  async create(data: CreateCategoryDto): Promise<Category> {
    onlineWrite();
    const row = normalizeCategory(
      (await api.post<CategoryResponse>("/categories", data)).data.data,
    );
    await cacheOnline(() => saveCategories([row]));
    return row;
  }
  async update(id: string, data: UpdateCategoryDto): Promise<Category> {
    onlineWrite();
    const row = normalizeCategory(
      (await api.put<CategoryResponse>(`/categories/${id}`, data)).data.data,
    );
    await cacheOnline(() => saveCategories([row]));
    return row;
  }
  async delete(id: string) {
    onlineWrite();
    await api.delete(`/categories/${id}`);
    await cacheOnline(() => deleteOfflineCategory(id));
  }
}
export default new CategoryService();
