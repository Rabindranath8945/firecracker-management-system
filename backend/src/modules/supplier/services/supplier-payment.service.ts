import mongoose, { Types, type ClientSession } from "mongoose";
import SupplierRepository from "../repositories/supplier.repository.js";
import SupplierPaymentRepository, {
  type SupplierPaymentQueryOptions,
} from "../repositories/supplier-payment.repository.js";
import Purchase from "../../purchase/models/purchase.model.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import type {
  SupplierPaymentMethod,
  SupplierPaymentType,
} from "../constants/supplier-payment.constants.js";
import {
  createSupplierPaymentSchema,
  updateSupplierPaymentSchema,
} from "../validators/supplier-payment.validator.js";

function workspaceOf(workspace: BusinessWorkspace) {
  if (
    !workspace ||
    !Types.ObjectId.isValid(workspace.businessId) ||
    !Types.ObjectId.isValid(workspace.userId) ||
    !Types.ObjectId.isValid(workspace.ownerId)
  ) {
    throw new Error("Verified business workspace required.");
  }
  return workspace;
}

function cents(value: number): number {
  const result = Math.round((value + Number.EPSILON) * 100);
  if (!Number.isFinite(value) || value < 0 || !Number.isSafeInteger(result))
    throw new Error("Invalid financial amount.");
  return result;
}
function assertSettlementMethod(method: SupplierPaymentMethod) {
  // CREDIT means an unpaid obligation, not money collected/paid.
  if (method === "CREDIT")
    throw new Error("CREDIT is not a settlement payment method.");
}
function referenceId(value?: string) {
  return value?.trim() || undefined;
}

class SupplierPaymentService {
  private async transaction<T>(
    work: (session: ClientSession) => Promise<T>,
  ): Promise<T> {
    const session = await mongoose.startSession();
    try {
      const result = await session.withTransaction(() => work(session), {
        readConcern: { level: "snapshot" },
        writeConcern: { w: "majority" },
        readPreference: "primary",
      });
      if (result === undefined)
        throw new Error("Supplier payment transaction returned no result.");
      return result;
    } finally {
      await session.endSession();
    }
  }

  private async assertOutstanding(
    supplierId: string,
    businessId: string,
    delta: number,
    session: ClientSession,
  ) {
    if (delta <= 0) return;
    const balance = await SupplierRepository.getBalance(
      supplierId,
      businessId,
      session,
    );
    if (delta > cents(balance.currentDue))
      throw new Error(
        "Payment amount exceeds the supplier's outstanding balance.",
      );
  }

  private async findReference(
    reference: string,
    supplierId: string,
    businessId: string,
    session: ClientSession,
    active: boolean,
  ) {
    if (!Types.ObjectId.isValid(reference))
      throw new Error("Invalid purchase id.");
    const purchase = await Purchase.findOne({
      _id: reference,
      businessId: new Types.ObjectId(businessId),
      supplier: new Types.ObjectId(supplierId),
      ...(active ? { isActive: true } : {}),
    })
      .session(session)
      .exec();
    if (!purchase)
      throw new Error(
        "Reference purchase not found for this supplier and business.",
      );
    return purchase;
  }

  /** A CURRENT_PURCHASE payment is a NEW payment that changes the linked
   * purchase's paidAmount/dueAmount. Initial purchase payments remain stored
   * directly on the purchase, without a duplicated payment row. */
  private async adjustPurchase(
    reference: string,
    supplierId: string,
    workspace: BusinessWorkspace,
    delta: number,
    session: ClientSession,
  ) {
    const purchase = await this.findReference(
      reference,
      supplierId,
      workspace.businessId,
      session,
      true,
    );
    const grand = cents(purchase.grandTotal);
    const paid = cents(purchase.paidAmount);
    const due = cents(purchase.dueAmount);
    if (paid > grand || paid + due !== grand)
      throw new Error(
        "Purchase payment totals are inconsistent; review before changing payments.",
      );
    const nextPaid = paid + delta;
    if (!Number.isSafeInteger(nextPaid) || nextPaid < 0 || nextPaid > grand)
      throw new Error(
        "Payment adjustment exceeds the purchase's payable or already paid amount.",
      );
    if (!delta) return;
    const nextDue = grand - nextPaid;
    const result = await Purchase.updateOne(
      {
        _id: purchase._id,
        businessId: new Types.ObjectId(workspace.businessId),
        supplier: new Types.ObjectId(supplierId),
        isActive: true,
        paidAmount: purchase.paidAmount,
        dueAmount: purchase.dueAmount,
      },
      {
        $set: {
          paidAmount: nextPaid / 100,
          dueAmount: nextDue / 100,
          paymentStatus:
            nextDue === 0 ? "PAID" : nextPaid === 0 ? "DUE" : "PARTIAL",
          updatedBy: new Types.ObjectId(workspace.userId),
        },
      },
      { session, runValidators: true },
    );
    if (result.matchedCount !== 1)
      throw new Error(
        "Purchase payment totals changed; retry after refreshing.",
      );
  }

  async create(data: unknown, workspace: BusinessWorkspace) {
    return this.transaction((session) =>
      this.createForSync(data, workspace, session),
    );
  }

  async createForSync(
    data: unknown,
    workspace: BusinessWorkspace,
    session: ClientSession,
  ) {
    if (!session.inTransaction())
      throw new Error("Active supplier payment transaction required.");
    const { businessId, userId } = workspaceOf(workspace);
    const validated = createSupplierPaymentSchema.parse(data);
    const supplierId = new Types.ObjectId(validated.supplier).toHexString();
    const reference = referenceId(validated.referencePurchase);
    const amount = cents(validated.amount);
    if (amount <= 0) throw new Error("Payment must be greater than zero.");
    assertSettlementMethod(validated.paymentMethod);
    if (validated.paymentType === "CURRENT_PURCHASE" && !reference)
      throw new Error("CURRENT_PURCHASE requires a reference purchase.");

    // Shared ledger lock prevents concurrent supplier payments from spending
    // the same outstanding balance. The purchase module will use it too.
    await SupplierRepository.lockPaymentLedger(supplierId, businessId, session);
    await this.assertOutstanding(supplierId, businessId, amount, session);
    if (validated.paymentType === "CURRENT_PURCHASE") {
      await this.adjustPurchase(
        reference!,
        supplierId,
        workspace,
        amount,
        session,
      );
    } else if (reference) {
      // PREVIOUS_DUE reference is context only; do NOT change that purchase.
      await this.findReference(
        reference,
        supplierId,
        businessId,
        session,
        true,
      );
    }
    return SupplierPaymentRepository.create(
      {
        supplier: new Types.ObjectId(supplierId),
        amount: amount / 100,
        paymentMethod: validated.paymentMethod,
        paymentType: validated.paymentType,
        paymentDate: validated.paymentDate,
        notes: validated.notes ?? "",
        ...(reference
          ? { referencePurchase: new Types.ObjectId(reference) }
          : {}),
        createdBy: new Types.ObjectId(userId),
      },
      businessId,
      session,
    );
  }

  async getById(id: string, workspace: BusinessWorkspace) {
    const payment = await SupplierPaymentRepository.findById(
      id,
      workspaceOf(workspace).businessId,
    );
    if (!payment) throw new Error("Supplier payment not found.");
    return payment;
  }

  async getAll(
    options: SupplierPaymentQueryOptions,
    workspace: BusinessWorkspace,
  ) {
    return SupplierPaymentRepository.findAll(
      options,
      workspaceOf(workspace).businessId,
    );
  }

  async getTotalBySupplier(
    supplierId: string,
    paymentType: SupplierPaymentType | undefined,
    workspace: BusinessWorkspace,
  ) {
    const { businessId } = workspaceOf(workspace);
    if (!(await SupplierRepository.findById(supplierId, businessId)))
      throw new Error("Supplier not found.");
    return SupplierPaymentRepository.getTotalBySupplier(
      supplierId,
      businessId,
      paymentType,
    );
  }

  async update(id: string, data: unknown, workspace: BusinessWorkspace) {
    const { businessId, userId } = workspaceOf(workspace);
    const validated = updateSupplierPaymentSchema.parse(data);
    return this.transaction(async (session) => {
      const existing = await SupplierPaymentRepository.findRawById(
        id,
        businessId,
        session,
      );
      if (!existing || !existing.isActive)
        throw new Error("Active supplier payment not found.");
      const supplierId = existing.supplier.toString();
      const reference = existing.referencePurchase?.toString();
      if (
        (validated.supplier !== undefined &&
          new Types.ObjectId(validated.supplier).toHexString() !==
            supplierId) ||
        (validated.paymentType !== undefined &&
          validated.paymentType !== existing.paymentType) ||
        (validated.referencePurchase !== undefined &&
          referenceId(validated.referencePurchase)?.toLowerCase() !== reference)
      ) {
        throw new Error(
          "Supplier, payment type and reference purchase cannot be changed. Reverse the payment and create a corrected one.",
        );
      }
      await SupplierRepository.lockPaymentLedger(
        supplierId,
        businessId,
        session,
        false,
      );
      const previous = cents(existing.amount);
      const next =
        validated.amount === undefined ? previous : cents(validated.amount);
      const delta = next - previous;
      if (validated.paymentMethod !== undefined || delta > 0)
        assertSettlementMethod(
          validated.paymentMethod ?? existing.paymentMethod,
        );
      await this.assertOutstanding(supplierId, businessId, delta, session);
      if (existing.paymentType === "CURRENT_PURCHASE") {
        if (!reference)
          throw new Error(
            "CURRENT_PURCHASE reference missing; manual reconciliation required.",
          );
        await this.adjustPurchase(
          reference,
          supplierId,
          workspace,
          delta,
          session,
        );
      } else if (reference) {
        await this.findReference(
          reference,
          supplierId,
          businessId,
          session,
          false,
        );
      }
      const updated = await SupplierPaymentRepository.update(
        id,
        {
          ...(validated.amount !== undefined ? { amount: next / 100 } : {}),
          ...(validated.paymentMethod !== undefined
            ? { paymentMethod: validated.paymentMethod }
            : {}),
          ...(validated.paymentDate !== undefined
            ? { paymentDate: validated.paymentDate }
            : {}),
          ...(validated.notes !== undefined ? { notes: validated.notes } : {}),
          updatedBy: new Types.ObjectId(userId),
        },
        businessId,
        session,
      );
      if (!updated)
        throw new Error("Supplier payment changed or was not found.");
      return updated;
    });
  }

  async delete(id: string, workspace: BusinessWorkspace) {
    const { businessId, userId } = workspaceOf(workspace);
    return this.transaction(async (session) => {
      const existing = await SupplierPaymentRepository.findRawById(
        id,
        businessId,
        session,
      );
      if (!existing || !existing.isActive)
        throw new Error("Active supplier payment not found.");
      const supplierId = existing.supplier.toString();
      const reference = existing.referencePurchase?.toString();
      await SupplierRepository.lockPaymentLedger(
        supplierId,
        businessId,
        session,
        false,
      );
      if (existing.paymentType === "CURRENT_PURCHASE") {
        if (!reference)
          throw new Error(
            "CURRENT_PURCHASE reference missing; manual reconciliation required.",
          );
        await this.adjustPurchase(
          reference,
          supplierId,
          workspace,
          -cents(existing.amount),
          session,
        );
      } else if (reference) {
        await this.findReference(
          reference,
          supplierId,
          businessId,
          session,
          false,
        );
      }
      // PREVIOUS_DUE is removed from the live due-payment sum by soft delete.
      const deleted = await SupplierPaymentRepository.delete(
        id,
        userId,
        businessId,
        session,
      );
      if (!deleted)
        throw new Error("Supplier payment changed or was not found.");
      return deleted;
    });
  }
}
export default new SupplierPaymentService();
