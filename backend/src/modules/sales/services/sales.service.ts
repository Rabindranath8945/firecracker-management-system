import mongoose, { Types } from "mongoose";
import SalesRepository, {
  type SaleQueryOptions,
} from "../repositories/sales.repository.js";
import Settings from "../../settings/models/settings.model.js";
import { settingsScopeForBusiness } from "../../settings/helpers/settings-scope.js";
import InventoryService from "../../inventory/index.js";
import { generateSequenceCode } from "../../../common/utils/generate-code.js";
import {
  createSaleSchema,
  updateSaleSchema,
} from "../validators/sales.validator.js";
import {
  createSaleWorkflow,
  saleTransaction,
  verifySalesWorkspace,
} from "../workflows/create-sale.workflow.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import { adjustSaleReceivable } from "../helpers/customer-receivable.js";
import { toCents } from "../helpers/sales-money.js";
import type { ISale } from "../interfaces/sales.interface.js";
function scope(workspace?: BusinessWorkspace | string) {
  if (!workspace || typeof workspace === "string")
    throw new Error("Verified sales workspace required.");
  return verifySalesWorkspace(workspace);
}
class SalesService {
  async create(data: unknown, workspace: BusinessWorkspace | string) {
    return createSaleWorkflow(createSaleSchema.parse(data), scope(workspace));
  }
  async getAll(options: SaleQueryOptions, workspace?: BusinessWorkspace) {
    return SalesRepository.findAll(options, scope(workspace).businessId);
  }
  async getById(id: string, workspace?: BusinessWorkspace) {
    const sale = await SalesRepository.findById(
      id,
      undefined,
      scope(workspace).businessId,
    );
    if (!sale) throw new Error("Sale not found.");
    return sale;
  }
  async getSummary(workspace?: BusinessWorkspace) {
    return SalesRepository.getTodaySummary(scope(workspace).businessId);
  }
  async getNextCode(workspace: BusinessWorkspace | string) {
    const { businessId, ownerId } = scope(workspace);
    const settings = await Settings.findOne(await settingsScopeForBusiness(businessId, ownerId))
      .select("numbering")
      .exec();
    const prefix = settings?.numbering?.sale;
    if (typeof prefix !== "string" || !prefix.trim())
      throw new Error("Sale numbering configuration missing.");
    const codes = await SalesRepository.getSaleCodes(undefined, businessId);
    return generateSequenceCode(
      codes.map((row) => row.saleNo).filter(Boolean),
      prefix,
    );
  }
  async update(
    id: string,
    data: unknown,
    workspace: BusinessWorkspace | string,
  ) {
    const { businessId, userId } = scope(workspace),
      validated = updateSaleSchema.parse(data);
    // A completed invoice is a financial snapshot. No caller may use this
    // general edit endpoint to change totals, customer, receipts or stock.
    if (Object.keys(validated).some((key) => key !== "notes"))
      throw new Error(
        "Only sale notes may be edited. Use the dedicated payment or cancellation workflow for financial changes.",
      );
    return saleTransaction(async (session) => {
      const sale = await SalesRepository.findRawById(id, businessId, session);
      if (!sale || !sale.isActive) throw new Error("Active sale not found.");
      const changes: Partial<ISale> = { updatedBy: new Types.ObjectId(userId) };
      if (validated.notes !== undefined) changes.notes = validated.notes;
      const updated = await SalesRepository.update(
        id,
        changes,
        session,
        businessId,
      );
      if (!updated) throw new Error("Sale update failed.");
      return updated;
    });
  }
  async delete(id: string, workspace: BusinessWorkspace | string) {
    const { businessId, userId } = scope(workspace);
    return saleTransaction(async (session) => {
      const sale = await SalesRepository.findRawById(id, businessId, session);
      if (!sale || !sale.isActive) throw new Error("Active sale not found.");
      if (toCents(sale.paidAmount) > 0)
        throw new Error(
          "Paid or partially paid sales require refund and reconciliation before cancellation.",
        );
      const due = toCents(sale.dueAmount);
      if (due !== toCents(sale.grandTotal))
        throw new Error("Sale balances require reconciliation.");
      const customer =
        sale.customer instanceof Types.ObjectId
          ? sale.customer.toHexString()
          : sale.customer
            ? String(sale.customer._id)
            : undefined;
      if (due > 0 && !customer)
        throw new Error("Outstanding walk-in sale requires reconciliation.");
      if (customer) {
        const db = mongoose.connection.db;
        if (!db) throw new Error("Database unavailable.");
        // Legacy customer payments are not reliably allocated to an invoice.
        // Block cancellation when there is any customer payment history rather
        // than guessing which invoice it settled.
        const payment = await db
          .collection("customerpayments")
          .findOne(
            { customer: new Types.ObjectId(customer) },
            { session, projection: { _id: 1 } },
          );
        if (payment)
          throw new Error(
            "Customer has payment history. Reconcile receipts before cancellation.",
          );
        if (due > 0)
          await adjustSaleReceivable(
            customer,
            businessId,
            -due,
            session,
            false,
          );
      }
      for (const item of [...sale.items].sort((a, b) =>
        String(a.product).localeCompare(String(b.product)),
      )) {
        await InventoryService.increaseStock(
          String(item.product),
          item.quantity,
          {
            businessId,
            createdBy: userId,
            type: "SALE_RETURN",
            referenceId: String(sale._id),
            referenceNo: sale.saleNo,
            notes: "Sale cancellation",
          },
          session,
        );
      }
      const cancelled = await SalesRepository.update(
        id,
        { isActive: false, updatedBy: new Types.ObjectId(userId) },
        session,
        businessId,
      );
      if (!cancelled) throw new Error("Sale cancellation failed.");
      return cancelled;
    });
  }
  async exportExcel(workspace?: BusinessWorkspace) {
    return SalesRepository.findAllForExport(scope(workspace).businessId);
  }
}
export default new SalesService();
