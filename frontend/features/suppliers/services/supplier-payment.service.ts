import { requireOnlineForm } from "@/libs/offline/v2/online-form-guard";
import api from "@/lib/api";
export type SupplierPaymentMethod =
  | "CASH"
  | "BANK"
  | "UPI"
  | "CARD"
  | "CHEQUE"
  | "CREDIT";
export type SupplierPaymentType = "CURRENT_PURCHASE" | "PREVIOUS_DUE";
export interface CreateSupplierPaymentInput {
  supplier: string;
  amount: number;
  paymentMethod: SupplierPaymentMethod;
  paymentType: SupplierPaymentType;
  paymentDate: string;
  referencePurchase?: string;
  notes?: string;
}
export interface SupplierPayment extends CreateSupplierPaymentInput {
  _id: string;
  isActive: boolean;
}
const path = "/supplier-payments";
export const supplierPaymentService = {
  async list(supplier: string): Promise<SupplierPayment[]> {
    const response = await api.get(path, { params: { supplier } });
    return response.data.data;
  },
  async create(input: CreateSupplierPaymentInput): Promise<SupplierPayment> {
    requireOnlineForm();
    return (await api.post(path, input)).data.data;
  },
  async total(
    supplier: string,
    paymentType?: SupplierPaymentType,
  ): Promise<number> {
    return (
      await api.get(`${path}/supplier/${supplier}/total`, {
        params: { paymentType },
      })
    ).data.data.total;
  },
};
