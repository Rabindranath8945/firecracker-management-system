import { Types, type ClientSession } from "mongoose";
import SupplierPayment from "../models/supplier-payment.model.js";
import type { ISupplierPayment } from "../interfaces/supplier-payment.interface.js";
import type { SupplierPaymentType } from "../constants/supplier-payment.constants.js";

export interface SupplierPaymentQueryOptions {
  supplier?: string;
  paymentType?: SupplierPaymentType;
  fromDate?: Date;
  toDate?: Date;
  isActive?: boolean;
}

class SupplierPaymentRepository {
  private scope(businessId?: string) {
    // The old purchase workflow still compiles but can never write unscoped.
    if (typeof businessId !== "string" || !Types.ObjectId.isValid(businessId))
      throw new Error("Verified payment business scope required.");
    return { businessId: new Types.ObjectId(businessId) };
  }

  async create(
    data: Partial<ISupplierPayment>,
    businessId?: string,
    session?: ClientSession,
  ) {
    const scope = this.scope(businessId);
    if (!session?.inTransaction())
      throw new Error("Active payment transaction required.");
    const [payment] = await SupplierPayment.create([{ ...data, ...scope }], {
      session,
    });
    if (!payment) throw new Error("Supplier payment could not be created.");
    return payment;
  }

  async findRawById(id: string, businessId: string, session?: ClientSession) {
    if (!Types.ObjectId.isValid(id)) return null;
    const query = SupplierPayment.findOne({
      ...this.scope(businessId),
      _id: id,
    });
    if (session) query.session(session);
    return query.exec();
  }

  async findById(id: string, businessId: string) {
    if (!Types.ObjectId.isValid(id)) return null;
    const scope = this.scope(businessId);
    return SupplierPayment.findOne({ ...scope, _id: id })
      .populate({
        path: "supplier",
        match: scope,
        select: "supplierCode name mobile",
      })
      .populate({
        path: "referencePurchase",
        match: scope,
        select: "purchaseNo invoiceNo grandTotal",
      })
      .lean()
      .exec();
  }

  async findAll(options: SupplierPaymentQueryOptions, businessId: string) {
    const {
      supplier,
      paymentType,
      fromDate,
      toDate,
      isActive = true,
    } = options;
    const scope = this.scope(businessId);
    const query: Record<string, unknown> = { ...scope, isActive };
    if (supplier !== undefined) {
      if (!Types.ObjectId.isValid(supplier))
        throw new Error("Invalid supplier id.");
      query.supplier = new Types.ObjectId(supplier);
    }
    if (paymentType) query.paymentType = paymentType;
    if (fromDate || toDate) {
      if (
        (fromDate && !Number.isFinite(fromDate.getTime())) ||
        (toDate && !Number.isFinite(toDate.getTime())) ||
        (fromDate && toDate && fromDate > toDate)
      )
        throw new Error("Invalid payment date range.");
      const paymentDate: Record<string, Date> = {};
      if (fromDate) paymentDate.$gte = fromDate;
      if (toDate) paymentDate.$lte = toDate;
      query.paymentDate = paymentDate;
    }
    return SupplierPayment.find(query)
      .populate({
        path: "supplier",
        match: scope,
        select: "supplierCode name mobile",
      })
      .populate({
        path: "referencePurchase",
        match: scope,
        select: "purchaseNo invoiceNo grandTotal",
      })
      .sort({ paymentDate: -1, createdAt: -1, _id: 1 })
      .lean()
      .exec();
  }

  async getTotalBySupplier(
    supplierId: string,
    businessId: string,
    paymentType?: SupplierPaymentType,
  ) {
    if (!Types.ObjectId.isValid(supplierId))
      throw new Error("Invalid supplier id.");
    const match = {
      ...this.scope(businessId),
      supplier: new Types.ObjectId(supplierId),
      isActive: true,
      ...(paymentType ? { paymentType } : {}),
    };
    const result = await SupplierPayment.aggregate<{ total: number }>([
      { $match: match },
      { $group: { _id: null, total: { $sum: "$amount" } } },
    ]);
    return (
      Math.round((Number(result[0]?.total ?? 0) + Number.EPSILON) * 100) / 100
    );
  }

  async update(
    id: string,
    data: Partial<ISupplierPayment>,
    businessId: string,
    session: ClientSession,
  ) {
    if (!session.inTransaction())
      throw new Error("Active payment transaction required.");
    if (!Types.ObjectId.isValid(id)) return null;
    const allowed = [
      "amount",
      "paymentMethod",
      "paymentDate",
      "notes",
      "updatedBy",
    ] as const;
    const changes = Object.fromEntries(
      allowed
        .filter((key) => data[key] !== undefined)
        .map((key) => [key, data[key]]),
    );
    return SupplierPayment.findOneAndUpdate(
      { ...this.scope(businessId), _id: id, isActive: true },
      { $set: changes },
      { session, returnDocument: "after", runValidators: true },
    );
  }

  async delete(
    id: string,
    userId: string,
    businessId: string,
    session: ClientSession,
  ) {
    if (!session.inTransaction())
      throw new Error("Active payment transaction required.");
    if (!Types.ObjectId.isValid(id) || !Types.ObjectId.isValid(userId))
      throw new Error("Invalid identifier.");
    return SupplierPayment.findOneAndUpdate(
      { ...this.scope(businessId), _id: id, isActive: true },
      {
        $set: { isActive: false, updatedBy: new Types.ObjectId(userId) },
      },
      { session, returnDocument: "after", runValidators: true },
    );
  }
}
export default new SupplierPaymentRepository();
