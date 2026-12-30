"use client";

import axios from "axios";

import { Capacitor } from "@capacitor/core";

import { dashboardApi } from "../api/dashboard.api";

import businessService from "@/features/business/services/business.service";

import { useAuthStore } from "@/features/auth/store/auth.store";

import { saveLocalDashboard } from "@/libs/offline/store/offline.dashboard-cache";

import {
  saveOfflineSession,
  clearOfflineSession,
} from "@/features/auth/store/offline-session.store";

import { saveVerifiedWorkspace } from "@/libs/offline/store/offline.session";

import { getOfflineDashboard } from "@/libs/offline/store/offline.dashboard";

import type { DashboardSummary } from "../types/dashboard.type";

class DashboardService {
  /* ---------------------------------------------------------------------- */
  /* Online Dashboard                                                       */
  /* ---------------------------------------------------------------------- */

  async getDashboard(
    stillCurrent: () => boolean = () => true,
  ): Promise<DashboardSummary> {
    const user = useAuthStore.getState().user;

    try {
      const response = await dashboardApi.getDashboard();

      if (!stillCurrent()) throw new Error("Dashboard request superseded.");
      const dashboard = response.data.data;

      /* ------------------------------------------------------------------ */
      /* Persist Verified Workspace                                         */
      /* ------------------------------------------------------------------ */

      if (user?.currentBusiness) {
        try {
          const business = await businessService.getCurrent();

          const currentUser = useAuthStore.getState().user;

          if (
            stillCurrent() &&
            business &&
            currentUser?.id === user.id &&
            currentUser.currentBusiness === business.id &&
            dashboard.business.businessId === business.businessId &&
            business.isActive &&
            business.status === "ACTIVE"
          ) {
            /* Save verified dashboard snapshot */

            await saveOfflineSession(currentUser, dashboard, business.id);

            /* Save identity into native SQLite */

            if (stillCurrent() && Capacitor.isNativePlatform()) {
              await saveVerifiedWorkspace(currentUser, business);
              if (stillCurrent())
                await saveLocalDashboard(dashboard, business.id);
            }
          }
        } catch (error) {
          if (
            stillCurrent() &&
            axios.isAxiosError(error) &&
            [401, 403].includes(error.response?.status ?? 0)
          ) {
            clearOfflineSession();
            throw error;
          }

          console.error("Workspace persistence failed:", error);
        }
      }

      /* Prevent returning outdated workspace data */

      const activeUser = useAuthStore.getState().user;

      if (
        activeUser?.id !== user?.id ||
        activeUser?.currentBusiness !== user?.currentBusiness
      ) {
        throw new Error("Business workspace changed.");
      }

      return dashboard;
    } catch (error) {
      if (
        stillCurrent() &&
        axios.isAxiosError(error) &&
        [401, 403].includes(error.response?.status ?? 0)
      ) {
        clearOfflineSession();
      }

      throw error;
    }
  }

  /* ---------------------------------------------------------------------- */
  /* SQLite Dashboard Read                                                  */
  /* ---------------------------------------------------------------------- */

  async getOfflineDashboard(): Promise<DashboardSummary> {
    return getOfflineDashboard();
  }
}

export default new DashboardService();
