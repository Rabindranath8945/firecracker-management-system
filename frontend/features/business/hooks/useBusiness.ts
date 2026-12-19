"use client";

import businessService from "../services/business.service";

import type {
  CreateBusinessRequest,
  UpdateBusinessRequest,
} from "../types/business.types";

export function useBusiness() {
  const createBusiness = async (payload: CreateBusinessRequest) => {
    return businessService.create(payload);
  };

  const searchBusiness = async (query: string) => {
    return businessService.search(query);
  };

  const updateBusiness = async (id: string, payload: UpdateBusinessRequest) => {
    return businessService.update(id, payload);
  };

  const getMyBusinesses = async () => {
    return businessService.getMine();
  };

  return {
    createBusiness,
    searchBusiness,
    updateBusiness,
    getMyBusinesses,

    // Backward compatibility with existing screens
    getMyBusiness: getMyBusinesses,
  };
}
