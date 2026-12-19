"use client";

import joinRequestService from "../services/join-request.service";

import type { CreateJoinRequest } from "../types/join-request.types";

export function useJoinRequest() {
  const createRequest = async (payload: CreateJoinRequest) => {
    return joinRequestService.create(payload);
  };

  const getPendingRequests = async () => {
    return joinRequestService.pending();
  };

  const approveRequest = async (id: string) => {
    return joinRequestService.approve(id);
  };

  const rejectRequest = async (id: string) => {
    return joinRequestService.reject(id);
  };

  return {
    createRequest,
    getPendingRequests,
    approveRequest,
    rejectRequest,
  };
}
