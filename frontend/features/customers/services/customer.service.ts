import { requireOnlineForm } from "@/libs/offline/v2/online-form-guard";
import { cacheOnline } from "@/lib/phase18-cache";
import api from "@/lib/api";

import {
  getCustomers as getOfflineCustomers,
  getCustomerById as getOfflineCustomerById,
  saveCustomers,
  deleteCustomer as deleteOfflineCustomer,
} from "@/libs/offline/store/offline.storage";

import type {
  Customer,
  CustomerFormData,
  CustomerListResponse,
} from "../types/customer";

/* -------------------------------------------------------------------------- */
/* QUERY PARAMETERS                                                           */
/* -------------------------------------------------------------------------- */

export interface GetCustomersParams {
  search?: string;
  status?: "ALL" | "ACTIVE" | "INACTIVE";
  sort?: string;
  page?: number;
  limit?: number;
}

/* -------------------------------------------------------------------------- */
/* HELPERS                                                                    */
/* -------------------------------------------------------------------------- */

function isOffline(): boolean {
  return typeof navigator !== "undefined" && !navigator.onLine;
}

function createOfflineId(): string {
  return `offline-customer-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 10)}`;
}

function createOfflineCustomer(payload: CustomerFormData): Customer {
  const now = new Date().toISOString();

  return {
    _id: createOfflineId(),

    customerCode: `OFF-${Date.now()}`,

    name: payload.name,

    mobile: payload.mobile,

    type: payload.type,

    openingBalance: payload.openingBalance ?? 0,

    creditLimit: 0,

    notes: "",

    isActive: payload.isActive ?? true,

    createdAt: now,

    updatedAt: now,

    ...(payload.email
      ? {
          email: payload.email,
        }
      : {}),

    ...(payload.address
      ? {
          address: payload.address,
        }
      : {}),

    ...(payload.gstNo
      ? {
          gstNo: payload.gstNo,
        }
      : {}),
  };
}

/* -------------------------------------------------------------------------- */
/* LOCAL FILTERING                                                            */
/* -------------------------------------------------------------------------- */

function filterOfflineCustomers(
  customers: Customer[],
  params: GetCustomersParams,
): Customer[] {
  const search = params.search?.trim().toLowerCase() ?? "";

  let result = [...customers];

  /* Search */

  if (search) {
    result = result.filter((customer) => {
      return (
        customer.name.toLowerCase().includes(search) ||
        customer.customerCode.toLowerCase().includes(search) ||
        customer.mobile.toLowerCase().includes(search)
      );
    });
  }

  /* Status */

  if (params.status === "ACTIVE") {
    result = result.filter((customer) => customer.isActive);
  }

  if (params.status === "INACTIVE") {
    result = result.filter((customer) => !customer.isActive);
  }

  /* Sort */

  switch (params.sort) {
    case "NAME_DESC":
      result.sort((a, b) => b.name.localeCompare(a.name));
      break;

    case "NEWEST":
      result.sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );
      break;

    case "OLDEST":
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

class CustomerService {
  /* ---------------------------------------------------------------------- */
  /* GET ALL CUSTOMERS                                                      */
  /* ---------------------------------------------------------------------- */

  async getCustomers(
    params: GetCustomersParams = {},
  ): Promise<CustomerListResponse> {
    /* -------------------------------------------------------------------- */
    /* OFFLINE                                                               */
    /* -------------------------------------------------------------------- */

    if (isOffline()) {
      const customers = await getOfflineCustomers();

      const filtered = filterOfflineCustomers(customers, params);

      const page = params.page ?? 1;
      const limit = params.limit ?? 20;

      const total = filtered.length;

      const start = (page - 1) * limit;

      const items = filtered.slice(start, start + limit);

      return {
        items,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit) || 1,
          hasNextPage: start + limit < total,
          hasPreviousPage: page > 1,
        },
      };
    }

    /* -------------------------------------------------------------------- */
    /* ONLINE                                                                */
    /* -------------------------------------------------------------------- */

    const response = await api.get("/customers", {
      params: {
        page: params.page ?? 1,
        limit: params.limit ?? 20,

        search:
          params.search && params.search.trim().length > 0
            ? params.search.trim()
            : undefined,

        isActive:
          params.status === undefined || params.status === "ALL"
            ? undefined
            : params.status === "ACTIVE",

        sort:
          params.sort === "NEWEST" || params.sort === "OLDEST"
            ? "createdAt"
            : "name",
        order:
          params.sort === "NAME_DESC" || params.sort === "NEWEST"
            ? "desc"
            : "asc",
      },
    });

    const data = response.data.data as CustomerListResponse;

    /*
     * Keep SQLite updated whenever
     * fresh server data arrives.
     */
    await cacheOnline(() => saveCustomers(data.items));

    return data;
  }

  /* ---------------------------------------------------------------------- */
  /* GET CUSTOMER BY ID                                                     */
  /* ---------------------------------------------------------------------- */

  async getCustomer(id: string): Promise<Customer> {
    if (isOffline()) {
      const customer = await getOfflineCustomerById(id);

      if (!customer) {
        throw new Error("Customer not found offline.");
      }

      return customer;
    }

    const response = await api.get(`/customers/${id}`);

    const customer = response.data.data as Customer;

    await cacheOnline(() => saveCustomers([customer]));

    return customer;
  }

  /* ---------------------------------------------------------------------- */
  /* CREATE CUSTOMER                                                        */
  /* ---------------------------------------------------------------------- */

  async createCustomer(payload: CustomerFormData): Promise<Customer> {
    requireOnlineForm();
    /* -------------------------------------------------------------------- */
    /* OFFLINE                                                               */
    /* -------------------------------------------------------------------- */

    requireOnlineForm();

    /* -------------------------------------------------------------------- */
    /* ONLINE                                                                */
    /* -------------------------------------------------------------------- */

    try {
      const response = await api.post("/customers", payload);

      const customer = response.data.data as Customer;

      await cacheOnline(() => saveCustomers([customer]));

      return customer;
    } catch (error) {
      // A timed-out write may already have committed. Never replay it as a new offline operation.
      throw error;
    }
  }

  /* ---------------------------------------------------------------------- */
  /* UPDATE CUSTOMER                                                        */
  /* ---------------------------------------------------------------------- */

  async updateCustomer(
    id: string,
    payload: CustomerFormData,
  ): Promise<Customer> {
    requireOnlineForm();
    /* -------------------------------------------------------------------- */
    /* OFFLINE                                                               */
    /* -------------------------------------------------------------------- */

    requireOnlineForm();

    /* -------------------------------------------------------------------- */
    /* ONLINE                                                                */
    /* -------------------------------------------------------------------- */

    try {
      const response = await api.put(`/customers/${id}`, payload);

      const customer = response.data.data as Customer;

      await cacheOnline(() => saveCustomers([customer]));

      return customer;
    } catch (error) {
      // A timed-out write may already have committed. Never replay it as a new offline operation.
      throw error;
    }
  }

  /* ---------------------------------------------------------------------- */
  /* DELETE CUSTOMER                                                        */
  /* ---------------------------------------------------------------------- */

  async deleteCustomer(id: string): Promise<void> {
    requireOnlineForm();
    /* -------------------------------------------------------------------- */
    /* OFFLINE                                                               */
    /* -------------------------------------------------------------------- */

    requireOnlineForm();

    /* -------------------------------------------------------------------- */
    /* ONLINE                                                                */
    /* -------------------------------------------------------------------- */

    try {
      await api.delete(`/customers/${id}`);

      await cacheOnline(() => deleteOfflineCustomer(id));
    } catch (error) {
      // A timed-out write may already have committed. Never replay it as a new offline operation.
      throw error;
    }
  }
}

/* -------------------------------------------------------------------------- */
/* EXPORT                                                                     */
/* -------------------------------------------------------------------------- */

export default new CustomerService();
