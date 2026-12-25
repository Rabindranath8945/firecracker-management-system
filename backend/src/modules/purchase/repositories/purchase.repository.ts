import { Types, type ClientSession } from "mongoose";
import Purchase from "../models/purchase.model.js";
import type { IPurchase } from "../interfaces/purchase.interface.js";
export interface PurchaseQueryOptions {
  page?: number;
  limit?: number;
  search?: string;
  supplier?: string;
  paymentStatus?: string;
  fromDate?: Date;
  toDate?: Date;
  isActive?: boolean;
  sort?: string;
  order?: "asc" | "desc";
}
const SUPPLIER_FIELDS =
  "name mobile supplierCode email gstNo address city state pinCode";
const PRODUCT_FIELDS =
  "name productCode image unit purchasePrice sellingPrice tax";
const SORT_FIELDS = new Set([
  "purchaseDate",
  "createdAt",
  "updatedAt",
  "purchaseNo",
  "invoiceNo",
  "grandTotal",
  "subtotal",
  "paidAmount",
  "dueAmount",
  "paymentStatus",
]);
const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
class PurchaseRepository {
  private scope(businessId?: string) {
    if (typeof businessId !== "string" || !Types.ObjectId.isValid(businessId))
      throw new Error("Verified purchase business scope required.");
    return { businessId: new Types.ObjectId(businessId) };
  }
  private scopedPopulation(businessId?: string) {
    const match = this.scope(businessId);
    return [
      { path: "supplier", match, select: SUPPLIER_FIELDS },
      { path: "items.product", match, select: PRODUCT_FIELDS },
    ];
  }
  async create(
    data: Partial<IPurchase>,
    businessId?: string,
    session?: ClientSession,
  ) {
    const scope = this.scope(businessId);
    if (!session?.inTransaction())
      throw new Error("Active purchase transaction required.");
    const [purchase] = await Purchase.create([{ ...data, ...scope }], {
      session,
    });
    if (!purchase) throw new Error("Purchase not created.");
    return purchase;
  }
  async find(businessId?: string) {
    return Purchase.find(this.scope(businessId)).populate(
      this.scopedPopulation(businessId),
    );
  }
  async clearBusinessData(
    _businessId: string,
  ): Promise<{ acknowledged: boolean; deletedCount: number }> {
    throw new Error(
      "Purchase data clearing disabled pending coordinated backup/restore audit.",
    );
  }
  async findById(id: string, businessId?: string) {
    if (!Types.ObjectId.isValid(id)) return null;
    return Purchase.findOne({ ...this.scope(businessId), _id: id }).populate(
      this.scopedPopulation(businessId),
    );
  }
  async findRawById(id: string, businessId: string, session: ClientSession) {
    if (!Types.ObjectId.isValid(id)) return null;
    return Purchase.findOne({ ...this.scope(businessId), _id: id })
      .session(session)
      .exec();
  }
  async findByPurchaseNo(purchaseNo: string, businessId?: string) {
    return Purchase.findOne({
      ...this.scope(businessId),
      purchaseNo: purchaseNo.trim().toUpperCase(),
    }).populate(this.scopedPopulation(businessId));
  }
  async findAll(options: PurchaseQueryOptions = {}, businessId?: string) {
    const {
      page = 1,
      limit = 20,
      search,
      supplier,
      paymentStatus,
      fromDate,
      toDate,
      isActive = true,
      sort = "purchaseDate",
      order = "desc",
    } = options;
    const query: Record<string, unknown> = {
      ...this.scope(businessId),
      isActive,
    };
    if (search?.trim()) {
      const keyword = new RegExp(escapeRegex(search.trim().slice(0, 120)), "i");
      query.$or = [{ purchaseNo: keyword }, { invoiceNo: keyword }];
    }
    if (supplier !== undefined) {
      if (!Types.ObjectId.isValid(supplier))
        throw new Error("Invalid supplier id.");
      query.supplier = new Types.ObjectId(supplier);
    }
    if (paymentStatus !== undefined) {
      if (!["PAID", "PARTIAL", "DUE"].includes(paymentStatus))
        throw new Error("Invalid payment status.");
      query.paymentStatus = paymentStatus;
    }
    if (fromDate || toDate) {
      const range: Record<string, Date> = {};
      if (fromDate) {
        if (!Number.isFinite(fromDate.getTime()))
          throw new Error("Invalid start date.");
        const start = new Date(fromDate);
        start.setHours(0, 0, 0, 0);
        range.$gte = start;
      }
      if (toDate) {
        if (!Number.isFinite(toDate.getTime()))
          throw new Error("Invalid end date.");
        const end = new Date(toDate);
        end.setHours(23, 59, 59, 999);
        range.$lte = end;
      }
      if (range.$gte && range.$lte && range.$gte > range.$lte)
        throw new Error("Invalid purchase date range.");
      query.purchaseDate = range;
    }
    const safePage =
      Number.isSafeInteger(page) && page > 0 ? Math.min(page, 1000000) : 1;
    const safeLimit =
      Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, 100) : 20;
    const safeSort = SORT_FIELDS.has(sort) ? sort : "purchaseDate";
    const [items, total] = await Promise.all([
      Purchase.find(query)
        .populate(this.scopedPopulation(businessId))
        .sort({ [safeSort]: order === "asc" ? 1 : -1, _id: 1 })
        .skip((safePage - 1) * safeLimit)
        .limit(safeLimit)
        .lean()
        .exec(),
      Purchase.countDocuments(query),
    ]);
    const totalPages = Math.ceil(total / safeLimit);
    return {
      items,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages,
        hasNextPage: safePage < totalPages,
        hasPreviousPage: safePage > 1 && totalPages > 0,
      },
    };
  }
  async update(
    id: string,
    data: Partial<IPurchase>,
    businessId?: string,
    session?: ClientSession,
  ) {
    const scope = this.scope(businessId);
    if (!session?.inTransaction())
      throw new Error("Active purchase transaction required.");
    const fields = [
      "supplier",
      "purchaseDate",
      "dueDate",
      "items",
      "subtotal",
      "taxAmount",
      "discount",
      "transportCharge",
      "grandTotal",
      "paidAmount",
      "dueAmount",
      "paymentMethod",
      "paymentStatus",
      "notes",
      "isActive",
      "updatedBy",
    ] as const;
    const changes = Object.fromEntries(
      fields
        .filter((key) => data[key] !== undefined)
        .map((key) => [key, data[key]]),
    );
    return Purchase.findOneAndUpdate(
      { ...scope, _id: id, isActive: true },
      { $set: changes },
      { session, returnDocument: "after", runValidators: true },
    );
  }
  async delete(
    id: string,
    businessId?: string,
    session?: ClientSession,
    userId?: string,
  ) {
    if (!userId || !Types.ObjectId.isValid(userId))
      throw new Error("Verified actor required.");
    return this.update(
      id,
      { isActive: false, updatedBy: new Types.ObjectId(userId) },
      businessId,
      session,
    );
  }
  async findAllForExport(businessId?: string) {
    return Purchase.find({ ...this.scope(businessId), isActive: true })
      .populate(this.scopedPopulation(businessId))
      .sort({ purchaseDate: -1, _id: 1 })
      .lean()
      .exec();
  }
  async findAllForBusinessExport(businessId: string) {
    return this.findAllForExport(businessId);
  }
  async findByPurchaseNoForBusiness(purchaseNo: string, businessId: string) {
    return Purchase.findOne({
      ...this.scope(businessId),
      purchaseNo: purchaseNo.trim().toUpperCase(),
    })
      .lean()
      .exec();
  }
  async findByInvoiceNoForBusiness(invoiceNo: string, businessId: string) {
    return Purchase.findOne({
      ...this.scope(businessId),
      invoiceNo: invoiceNo.trim().toUpperCase(),
    })
      .lean()
      .exec();
  }
  async bulkCreate(_purchases: Partial<IPurchase>[]): Promise<IPurchase[]> {
    throw new Error(
      "Direct bulk purchase creation disabled. Use the transactional import workflow.",
    );
  }
  async getPurchaseCodes(businessId?: string, session?: ClientSession) {
    const query = Purchase.find(this.scope(businessId))
      .select("purchaseNo -_id")
      .lean();
    if (session) query.session(session);
    return query.exec();
  }
  async getInvoiceCodes(businessId?: string, session?: ClientSession) {
    const query = Purchase.find(this.scope(businessId))
      .select("invoiceNo -_id")
      .lean();
    if (session) query.session(session);
    return query.exec();
  }
  async findByPurchaseNos(purchaseNos: string[], businessId?: string) {
    return Purchase.find({
      ...this.scope(businessId),
      purchaseNo: { $in: purchaseNos.map((x) => x.trim().toUpperCase()) },
    }).select("purchaseNo invoiceNo");
  }
}
export default new PurchaseRepository();
