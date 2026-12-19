import authService from "./auth.service";

import BusinessService from "@/features/business/services/business.service";

import { useAuthStore } from "../store/auth.store";

import type { User } from "../types/auth.types";

export type BootstrapResult =
  | { type: "ONBOARDING" }
  | { type: "SELECT_BUSINESS" }
  | { type: "DASHBOARD" };

class BootstrapService {
  async initialize(existingUser?: User): Promise<BootstrapResult> {
    const user = existingUser ?? (await authService.me());

    const businesses = await BusinessService.getMine();

    /* No business */

    if (businesses.length === 0) {
      return {
        type: "ONBOARDING",
      };
    }

    /* Existing authorized business */

    const currentBusiness = businesses.find(
      (business) => business.id === user.currentBusiness,
    );

    if (currentBusiness) {
      return {
        type: "DASHBOARD",
      };
    }

    /* Single available business */

    if (businesses.length === 1) {
      const business = businesses[0];

      if (business) {
        await BusinessService.switchBusiness(business.id);

        useAuthStore.getState().setUser({
          ...user,

          currentBusiness: business.id,
        });

        return {
          type: "DASHBOARD",
        };
      }
    }

    /* Multiple businesses */

    return {
      type: "SELECT_BUSINESS",
    };
  }
}

export default new BootstrapService();
