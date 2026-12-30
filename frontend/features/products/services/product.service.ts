import { requireOnlineForm } from "@/libs/offline/v2/online-form-guard";
import { cacheOnline } from "@/lib/phase18-cache";
import api from "@/lib/api";

import type { Product } from "../types/product.types";
import type { ProductFormData } from "../schemas/product.schema";

import {
  deleteProduct as deleteOfflineProduct,
  getProductById as getOfflineProductById,
  getProducts as getOfflineProducts,
  saveProducts,
} from "@/libs/offline/store/offline.storage";

/* -------------------------------------------------------------------------- */
/* TYPES                                                                      */
/* -------------------------------------------------------------------------- */

interface GetProductsParams {
  search?: string;
  category?: string;
  subCategory?: string;
  stockFilter?: string;
  sortBy?: string;
  page?: number;
  limit?: number;
}

interface ProductResponse {
  success: boolean;
  message: string;
  data: Product;
}

/* -------------------------------------------------------------------------- */
/* ONLINE STATUS                                                              */
/* -------------------------------------------------------------------------- */

function isOnline(): boolean {
  if (typeof navigator === "undefined") {
    return true;
  }

  return navigator.onLine;
}

/* -------------------------------------------------------------------------- */
/* OFFLINE FILTER                                                             */
/* -------------------------------------------------------------------------- */

function filterProducts(
  products: Product[],
  params: GetProductsParams,
): Product[] {
  let result = [...products];

  /* Search */

  if (params.search?.trim()) {
    const search = params.search.trim().toLowerCase();

    result = result.filter(
      (product) =>
        product.name.toLowerCase().includes(search) ||
        product.productCode.toLowerCase().includes(search) ||
        product.barcode?.toLowerCase().includes(search),
    );
  }

  /* Category */

  if (params.category && params.category !== "ALL") {
    result = result.filter(
      (product) => product.category?._id === params.category,
    );
  }

  /* Sub Category */

  if (params.subCategory && params.subCategory !== "ALL") {
    result = result.filter(
      (product) => product.subCategory?._id === params.subCategory,
    );
  }

  /* Stock */

  switch (params.stockFilter) {
    case "LOW_STOCK":
      result = result.filter(
        (product) => product.stock > 0 && product.stock <= product.minimumStock,
      );
      break;

    case "OUT_OF_STOCK":
      result = result.filter((product) => product.stock === 0);
      break;

    case "IN_STOCK":
      result = result.filter((product) => product.stock > product.minimumStock);
      break;
  }

  /* Sort */

  switch (params.sortBy) {
    case "NAME_DESC":
      result.sort((a, b) => b.name.localeCompare(a.name));
      break;

    case "PRICE_ASC":
      result.sort((a, b) => a.sellingPrice - b.sellingPrice);
      break;
    case "PRICE_DESC":
      result.sort((a, b) => b.sellingPrice - a.sellingPrice);
      break;
    case "STOCK_ASC":
      result.sort((a, b) => a.stock - b.stock);
      break;
    case "STOCK_DESC":
      result.sort((a, b) => b.stock - a.stock);
      break;
    case "Newest":
      result.sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );
      break;

    case "Oldest":
      result.sort(
        (a, b) =>
          new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
      );
      break;

    default:
      result.sort((a, b) => a.name.localeCompare(b.name));
  }

  return result;
}

/* -------------------------------------------------------------------------- */
/* SERVICE                                                                    */
/* -------------------------------------------------------------------------- */

class ProductService {
  /* ------------------------------------------------------------------------ */
  /* GET PRODUCTS                                                             */
  /* ------------------------------------------------------------------------ */

  async getProducts(params: GetProductsParams = {}) {
    const page = params.page ?? 1;
    const limit = Math.min(100, Math.max(1, params.limit ?? 20));

    if (!isOnline()) {
      const products = await getOfflineProducts();

      const filtered = filterProducts(products, params);

      const total = filtered.length;

      return {
        items: filtered.slice((page - 1) * limit, page * limit),
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
          hasNextPage: page < Math.ceil(total / limit),
          hasPreviousPage: page > 1,
        },
      };
    }

    try {
      const response = await api.get("/products", {
        params: {
          page,
          limit,

          search:
            params.search && params.search !== "" ? params.search : undefined,

          category:
            params.category && params.category !== "ALL"
              ? params.category
              : undefined,

          subCategory:
            params.subCategory && params.subCategory !== "ALL"
              ? params.subCategory
              : undefined,

          stock:
            params.stockFilter && !["All", "ALL"].includes(params.stockFilter)
              ? params.stockFilter
              : undefined,

          sort:
            params.sortBy && params.sortBy !== "A-Z"
              ? params.sortBy
              : undefined,
        },
      });

      const result = response.data.data;

      if (result.items) {
        await cacheOnline(() => saveProducts(result.items));
      }

      return result;
    } catch (error) {
      if (isOnline()) throw error;
      console.warn("Product API unavailable. Using offline data.", error);

      const products = await getOfflineProducts();

      const filtered = filterProducts(products, params);

      const total = filtered.length;

      return {
        items: filtered.slice((page - 1) * limit, page * limit),
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
          hasNextPage: page < Math.ceil(total / limit),
          hasPreviousPage: page > 1,
        },
      };
    }
  }

  /* ------------------------------------------------------------------------ */
  /* GET PRODUCT                                                              */
  /* ------------------------------------------------------------------------ */

  async getProduct(id: string): Promise<Product> {
    if (!id) {
      throw new Error("Invalid product ID.");
    }

    if (!isOnline()) {
      const product = await getOfflineProductById(id);

      if (!product) {
        throw new Error("Product not found offline.");
      }

      return product;
    }

    try {
      const response = await api.get<ProductResponse>(`/products/${id}`);

      const product = response.data.data;

      await cacheOnline(() => saveProducts([product]));

      return product;
    } catch (error) {
      if (isOnline()) throw error;
      const product = await getOfflineProductById(id);

      if (!product) {
        throw error;
      }

      return product;
    }
  }

  /* ------------------------------------------------------------------------ */
  /* NEXT PRODUCT CODE                                                        */
  /* ------------------------------------------------------------------------ */

  async getNextProductCode() {
    if (!isOnline()) {
      return `OFFLINE-${Date.now()}`;
    }

    const response = await api.get("/products/next-code");

    return response.data.data.productCode;
  }

  /* ------------------------------------------------------------------------ */
  /* CREATE                                                                   */
  /* ------------------------------------------------------------------------ */

  async createProduct(data: ProductFormData): Promise<Product> {
    requireOnlineForm();

    const response = await api.post<ProductResponse>("/products", data);

    const product = response.data.data;

    await cacheOnline(() => saveProducts([product]));

    return product;
  }

  /* ------------------------------------------------------------------------ */
  /* UPDATE                                                                   */
  /* ------------------------------------------------------------------------ */

  async updateProduct(id: string, data: ProductFormData): Promise<Product> {
    requireOnlineForm();
    if (!id) {
      throw new Error("Invalid product ID.");
    }

    requireOnlineForm();

    const response = await api.put<ProductResponse>(`/products/${id}`, data);

    const product = response.data.data;

    await cacheOnline(() => saveProducts([product]));

    return product;
  }

  /* ------------------------------------------------------------------------ */
  /* DELETE                                                                   */
  /* ------------------------------------------------------------------------ */

  async deleteProduct(id: string) {
    requireOnlineForm();
    if (!id) {
      throw new Error("Invalid product ID.");
    }

    requireOnlineForm();

    const response = await api.delete(`/products/${id}`);

    await cacheOnline(() => deleteOfflineProduct(id));

    return response.data.data;
  }

  /* ------------------------------------------------------------------------ */
  /* EXPORT                                                                   */
  /* ------------------------------------------------------------------------ */

  async exportProducts() {
    if (!isOnline()) {
      throw new Error("Product export requires an internet connection.");
    }

    const response = await api.get("/products/export", {
      responseType: "blob",
    });

    return response.data;
  }
}

export default new ProductService();
