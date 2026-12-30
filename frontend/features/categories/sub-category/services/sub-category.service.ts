import { cacheOnline } from "@/lib/phase18-cache";
import api from "@/lib/api";
import { collectPages } from "@/lib/phase18-pages";

import type { SubCategory } from "../types/sub-category";

import {
  deleteSubCategory as deleteOfflineSubCategory,
  saveSubCategories,
} from "@/libs/offline/store/offline.storage";

import {
  taxonomyOfflineMode,
  readSubCategories,
} from "@/libs/offline/v2/taxonomy-client";

/* -------------------------------------------------------------------------- */
/* DTOs                                                                       */
/* -------------------------------------------------------------------------- */

export interface CreateSubCategoryDto {
  name: string;
  category: string;
  description?: string;
  image?: string;
  isActive?: boolean;
}

export interface UpdateSubCategoryDto {
  name?: string;
  category?: string;
  description?: string;
  image?: string;
  isActive?: boolean;
}

/* -------------------------------------------------------------------------- */
/* API RESPONSE TYPES                                                         */
/* -------------------------------------------------------------------------- */

interface SubCategoryListResponse {
  success: boolean;
  message: string;
  data: {
    items: SubCategory[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

interface SubCategoryResponse {
  success: boolean;
  message: string;
  data: SubCategory;
}

interface DeleteSubCategoryResponse {
  success: boolean;
  message: string;
}

type Params = {
  page?: number;
  limit?: number;
  search?: string;
  sort?: string;
  order?: "asc" | "desc";
  category?: string;
  isActive?: boolean;
};
const parent = (x: SubCategory) =>
  typeof x.category === "object" ? x.category?._id : x.category;
function onlineWrite() {
  if (taxonomyOfflineMode())
    throw new Error("Use the verified offline subcategory draft form.");
}
class SubCategoryService {
  async getSubCategories(
    params?: Params,
  ): Promise<SubCategoryListResponse["data"]> {
    const page = params?.page ?? 1,
      limit = params?.limit ?? 20;
    if (taxonomyOfflineMode()) {
      const search = params?.search?.trim().toLowerCase();
      const items = (await readSubCategories()).filter(
        (x) =>
          (!params?.category || parent(x) === params.category) &&
          (params?.isActive === undefined || x.isActive === params.isActive) &&
          (!search ||
            x.name.toLowerCase().includes(search) ||
            x.subCategoryCode.toLowerCase().includes(search)),
      );
      if (params?.order === "desc") items.reverse();
      return {
        items: items.slice((page - 1) * limit, page * limit),
        total: items.length,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(items.length / limit)),
      };
    }
    const result = (
      await api.get<SubCategoryListResponse>("/sub-categories", {
        params: { ...params, page, limit },
      })
    ).data.data;
    await cacheOnline(() => saveSubCategories(result.items));
    return result;
  }
  async getAllSubCategories(category?: string): Promise<SubCategory[]> {
    if (taxonomyOfflineMode())
      return (await readSubCategories()).filter(
        (x) => !category || parent(x) === category,
      );
    const rows = await collectPages(
      async (page) =>
        (
          await api.get<SubCategoryListResponse>("/sub-categories", {
            params: { category, page, limit: 100 },
          })
        ).data.data,
    );
    await cacheOnline(() => saveSubCategories(rows));
    return rows;
  }
  async getByCategory(categoryId: string) {
    if (!categoryId) throw new Error("Invalid category ID.");
    return this.getAllSubCategories(categoryId);
  }
  async getSubCategory(id: string): Promise<SubCategory> {
    if (taxonomyOfflineMode()) {
      const row = (await readSubCategories()).find((r) => r._id === id);
      if (!row)
        throw new Error("Subcategory not available in verified snapshot.");
      return row;
    }
    const row = (await api.get<SubCategoryResponse>(`/sub-categories/${id}`))
      .data.data;
    await cacheOnline(() => saveSubCategories([row]));
    return row;
  }
  async create(data: CreateSubCategoryDto): Promise<SubCategory> {
    onlineWrite();
    const row = (await api.post<SubCategoryResponse>("/sub-categories", data))
      .data.data;
    await cacheOnline(() => saveSubCategories([row]));
    return row;
  }
  async update(id: string, data: UpdateSubCategoryDto): Promise<SubCategory> {
    onlineWrite();
    const row = (
      await api.put<SubCategoryResponse>(`/sub-categories/${id}`, data)
    ).data.data;
    await cacheOnline(() => saveSubCategories([row]));
    return row;
  }
  async delete(id: string) {
    onlineWrite();
    await api.delete<DeleteSubCategoryResponse>(`/sub-categories/${id}`);
    await cacheOnline(() => deleteOfflineSubCategory(id));
  }
}
export default new SubCategoryService();
