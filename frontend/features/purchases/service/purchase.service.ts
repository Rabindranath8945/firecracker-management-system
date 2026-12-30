import { requireOnlineForm } from "@/libs/offline/v2/online-form-guard";
import api from "@/lib/api";
import { collectPages } from "@/lib/phase18-pages";

import {
  createOfflinePurchase,
  deleteOfflinePurchase,
  getOfflinePurchase,
  getOfflinePurchases,
  updateOfflinePurchase,
} from "@/libs/offline/store/offline.purchases";

import {
  addToSyncQueue,
  cancelPendingCreate,
  updatePendingCreatePayload,
} from "@/libs/offline/sync/sync.queue";

import { buildPurchasePayload } from "../api/purchases.api";

import type { CreatePurchaseRequest, Purchase } from "../types/purchase.types";

/* -------------------------------------------------------------------------- */
/* SERVICE                                                                    */
/* -------------------------------------------------------------------------- */

class PurchaseService {
  /* ------------------------------------------------------------------------ */
  /* GET PURCHASE                                                             */
  /* ------------------------------------------------------------------------ */

  async getPurchase(id: string): Promise<Purchase> {
    if (!id) {
      throw new Error("Purchase ID is required.");
    }

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      const purchase = await getOfflinePurchase(id);

      if (!purchase) {
        throw new Error("Purchase not found offline.");
      }

      return purchase as unknown as Purchase;
    }

    const response = await api.get(`/purchases/${id}`);

    return response.data.data;
  }

  /* ------------------------------------------------------------------------ */
  /* GET ALL                                                                  */
  /* ------------------------------------------------------------------------ */

  async getPurchases(): Promise<Purchase[]> {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      const purchases = await getOfflinePurchases();

      return purchases as unknown as Purchase[];
    }

    return collectPages<Purchase>(async (page) => {
      const response = await api.get("/purchases", {
        params: { page, limit: 100 },
      });
      const data = response.data.data;
      return { items: data.items, totalPages: data.pagination.totalPages };
    });
  }

  /* ------------------------------------------------------------------------ */
  /* CREATE                                                                   */
  /* ------------------------------------------------------------------------ */

  async createPurchase(data: CreatePurchaseRequest): Promise<Purchase> {
    requireOnlineForm();
    const response = await api.post("/purchases", buildPurchasePayload(data));
    return response.data.data;
  }

  /* ------------------------------------------------------------------------ */
  /* UPDATE                                                                   */
  /* ------------------------------------------------------------------------ */

  async updatePurchase(
    id: string,
    data: CreatePurchaseRequest,
  ): Promise<Purchase> {
    requireOnlineForm();
    if (!id) throw new Error("Purchase ID is required.");
    const response = await api.put(
      `/purchases/${id}`,
      buildPurchasePayload(data),
    );
    return response.data.data;
  }

  /* ------------------------------------------------------------------------ */
  /* DELETE                                                                   */
  /* ------------------------------------------------------------------------ */

  async deletePurchase(id: string): Promise<void> {
    requireOnlineForm();
    if (!id) throw new Error("Purchase ID is required.");
    await api.delete(`/purchases/${id}`);
  }
}

export default new PurchaseService();
