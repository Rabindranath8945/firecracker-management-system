import api from "@/lib/api";

import type { ApiResponse } from "@/types/api.types";

import type {
  JoinRequest,
  CreateJoinRequest,
} from "../types/join-request.types";

export const joinRequestApi = {
  create(payload: CreateJoinRequest) {
    return api.post<ApiResponse<JoinRequest>>("/join-requests", payload);
  },

  pending() {
    return api.get<ApiResponse<JoinRequest[]>>("/join-requests/pending");
  },

  approve(id: string) {
    return api.patch<ApiResponse<JoinRequest>>(`/join-requests/${id}/approve`);
  },

  reject(id: string) {
    return api.patch<ApiResponse<JoinRequest>>(`/join-requests/${id}/reject`);
  },
};
