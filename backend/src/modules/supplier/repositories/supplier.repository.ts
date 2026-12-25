import { Types, type ClientSession } from "mongoose";
import Supplier from "../models/supplier.model.js";
import Purchase from "../../purchase/models/purchase.model.js";
import SupplierPayment from "../models/supplier-payment.model.js";
import type { ISupplier } from "../interfaces/supplier.interface.js";

export interface SupplierQueryOptions {
  page?: number;
  limit?: number;
  search?: string;
  sort?: string;
  order?: "asc" | "desc";
  isActive?: boolean;
}

interface PurchaseSummary {
  _id: Types.ObjectId;
  totalPurchases: number;
  totalPurchasePaid: number;
  totalPurchaseDue: number;
  lastPurchaseDate: Date | null;
}
interface PaymentSummary {
  _id: Types.ObjectId;
  totalPreviousDuePaid: number;
}
const SORT_FIELDS = new Set([
  "name",
  "supplierCode",
  "mobile",
  "email",
  "city",
  "state",
  "openingBalance",
  "createdAt",
  "updatedAt",
]);
const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const code = (value: string) => value.trim().toUpperCase();
const roundMoney = (value: number) =>
  Math.round((value + Number.EPSILON) * 100) / 100;

class SupplierRepository {
  private scope(businessId?: string) {
    // Optional only for TWO old call signatures while dependent modules are
    // corrected; never fall back to an unscoped query.
    if (typeof businessId !== "string" || !Types.ObjectId.isValid(businessId)) {
      throw new Error("Verified supplier business scope is required.");
    }
    return { businessId: new Types.ObjectId(businessId) };
  }

  async create(data: Partial<ISupplier>, businessId: string) {
    return Supplier.create({ ...data, ...this.scope(businessId) });
  }

  async find(businessId: string) {
    return Supplier.find(this.scope(businessId));
  }

  async findByName(name: string, businessId: string) {
    return Supplier.findOne({
      ...this.scope(businessId),
      name: new RegExp(`^${escapeRegex(name.trim())}$`, "i"),
    });
  }

  // The purchase and supplier-payment callers currently omit businessId.
  // They remain compilable but fail closed until their scoped calls are added.
  async findById(id: string, businessId?: string) {
    const scope = this.scope(businessId);
    if (!Types.ObjectId.isValid(id)) return null;
    return Supplier.findOne({ ...scope, _id: id });
  }

  async findByCode(supplierCode: string, businessId: string) {
    return Supplier.findOne({
      ...this.scope(businessId),
      supplierCode: code(supplierCode),
    });
  }

  async findCodes(businessId: string) {
    return Supplier.find({
      ...this.scope(businessId),
      supplierCode: { $exists: true, $ne: "" },
    }).select("supplierCode");
  }

  async findByMobile(mobile: string, businessId: string) {
    return Supplier.findOne({
      ...this.scope(businessId),
      mobile: mobile.trim(),
    });
  }

  async findByMobiles(mobiles: string[], businessId: string) {
    return Supplier.find({
      ...this.scope(businessId),
      mobile: { $in: mobiles.map((m) => m.trim()) },
    }).select("mobile");
  }

  async findByCodes(supplierCodes: string[], businessId: string) {
    return Supplier.find({
      ...this.scope(businessId),
      supplierCode: { $in: supplierCodes.map(code) },
    }).select("supplierCode");
  }

  // For the authorized whole-business reset workflow only, not supplier CRUD.
  async clearBusinessData(businessId: string) {
    return Supplier.deleteMany(this.scope(businessId));
  }

  async bulkCreate(suppliers: Partial<ISupplier>[], businessId: string) {
    const scope = this.scope(businessId);
    return Supplier.insertMany(
      suppliers.map((supplier) => ({ ...supplier, ...scope })),
      { ordered: false },
    );
  }

  async findAllForExport(businessId: string) {
    return Supplier.find({ ...this.scope(businessId), isActive: true })
      .sort({ name: 1, _id: 1 })
      .lean()
      .exec();
  }

  // A single supplier ledger write serializes concurrent payment transactions.
  // The purchase workflow must use this same lock when it is corrected.
  async lockPaymentLedger(
    id: string,
    businessId: string,
    session: ClientSession,
    requireActive = true,
  ) {
    const scope = this.scope(businessId);
    if (!Types.ObjectId.isValid(id) || !session.inTransaction())
      throw new Error("Active supplier transaction required.");
    const result = await Supplier.updateOne(
      { ...scope, _id: id, ...(requireActive ? { isActive: true } : {}) },
      { $inc: { __v: 1 } },
      { session, timestamps: false },
    );
    if (result.matchedCount !== 1)
      throw new Error("Supplier not found or inactive in this business.");
  }

  private async balances(
    businessId: string,
    supplierIds: Types.ObjectId[],
    session?: ClientSession,
  ) {
    const scope = this.scope(businessId);
    if (!supplierIds.length)
      return {
        purchases: new Map<string, PurchaseSummary>(),
        payments: new Map<string, PaymentSummary>(),
      };
    const purchaseQuery = Purchase.aggregate<PurchaseSummary>([
      { $match: { ...scope, supplier: { $in: supplierIds }, isActive: true } },
      {
        $group: {
          _id: "$supplier",
          totalPurchases: { $sum: "$grandTotal" },
          totalPurchasePaid: { $sum: "$paidAmount" },
          totalPurchaseDue: { $sum: "$dueAmount" },
          lastPurchaseDate: { $max: "$purchaseDate" },
        },
      },
    ]);
    const paymentQuery = SupplierPayment.aggregate<PaymentSummary>([
      {
        $match: {
          ...scope,
          supplier: { $in: supplierIds },
          isActive: true,
          paymentType: "PREVIOUS_DUE",
        },
      },
      {
        $group: { _id: "$supplier", totalPreviousDuePaid: { $sum: "$amount" } },
      },
    ]);
    // Do not run parallel operations on a transaction session.
    const [purchases, payments]: [PurchaseSummary[], PaymentSummary[]] = session
      ? [
          await purchaseQuery.session(session).exec(),
          await paymentQuery.session(session).exec(),
        ]
      : await Promise.all([purchaseQuery.exec(), paymentQuery.exec()]);
    return {
      purchases: new Map(purchases.map((row) => [String(row._id), row])),
      payments: new Map(payments.map((row) => [String(row._id), row])),
    };
  }

  private totals(
    opening: number,
    purchase?: PurchaseSummary,
    payment?: PaymentSummary,
  ) {
    const openingBalance = roundMoney(Number(opening ?? 0));
    const totalPurchases = roundMoney(Number(purchase?.totalPurchases ?? 0));
    const totalPurchasePaid = roundMoney(
      Number(purchase?.totalPurchasePaid ?? 0),
    );
    const totalPurchaseDue = roundMoney(
      Number(purchase?.totalPurchaseDue ?? 0),
    );
    const previousDuePaid = roundMoney(
      Number(payment?.totalPreviousDuePaid ?? 0),
    );
    // Preserve the verified historical balance formula. CURRENT_PURCHASE
    // payments are already included in Purchase.paidAmount.
    const currentDue = roundMoney(
      Math.max(0, openingBalance + totalPurchaseDue - previousDuePaid),
    );
    return {
      openingBalance,
      totalPurchases,
      totalPaid: roundMoney(totalPurchasePaid + previousDuePaid),
      totalDue: currentDue,
      currentDue,
      lastPurchaseDate: purchase?.lastPurchaseDate ?? null,
    };
  }

  async findAll(options: SupplierQueryOptions, businessId: string) {
    const {
      page = 1,
      limit = 20,
      search,
      sort = "name",
      order = "asc",
      isActive = true,
    } = options;
    const safePage =
      Number.isSafeInteger(page) && page > 0 ? Math.min(page, 1000000) : 1;
    const safeLimit =
      Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, 100) : 20;
    const safeSort = SORT_FIELDS.has(sort) ? sort : "name";
    const query: Record<string, unknown> = {
      ...this.scope(businessId),
      isActive,
    };
    if (search?.trim()) {
      const re = new RegExp(escapeRegex(search.trim().slice(0, 120)), "i");
      query.$or = [
        { supplierCode: re },
        { name: re },
        { mobile: re },
        { email: re },
      ];
    }
    const [items, total] = await Promise.all([
      Supplier.find(query)
        .sort({ [safeSort]: order === "desc" ? -1 : 1, _id: 1 })
        .skip((safePage - 1) * safeLimit)
        .limit(safeLimit)
        .lean()
        .exec(),
      Supplier.countDocuments(query),
    ]);
    const { purchases, payments } = await this.balances(
      businessId,
      items.map((row) => row._id),
    );
    const enrichedItems = items.map((supplier) => {
      const key = String(supplier._id);
      const totals = this.totals(
        supplier.openingBalance,
        purchases.get(key),
        payments.get(key),
      );
      return {
        ...supplier,
        ...totals,
        openingBalance: supplier.openingBalance,
        lastPurchaseDate: totals.lastPurchaseDate ?? undefined,
      };
    });
    const totalPages = Math.ceil(total / safeLimit);
    return {
      items: enrichedItems,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages,
        hasNextPage: safePage < totalPages,
        hasPreviousPage: safePage > 1,
      },
    };
  }

  async update(id: string, data: Partial<ISupplier>, businessId: string) {
    const scope = this.scope(businessId);
    if (!Types.ObjectId.isValid(id)) return null;
    // Never allow ownership, identity, or original audit metadata to change.
    const allowed = [
      "supplierCode",
      "name",
      "mobile",
      "alternateMobile",
      "email",
      "gstNo",
      "address",
      "city",
      "state",
      "pinCode",
      "openingBalance",
      "notes",
      "isActive",
      "updatedBy",
    ] as const;
    const changes = Object.fromEntries(
      allowed
        .filter((key) => data[key] !== undefined)
        .map((key) => [key, data[key]]),
    );
    return Supplier.findOneAndUpdate(
      { ...scope, _id: id },
      { $set: changes },
      { returnDocument: "after", runValidators: true },
    );
  }

  async delete(id: string, businessId: string, userId: string) {
    if (!Types.ObjectId.isValid(userId)) throw new Error("Invalid user.");
    return this.update(
      id,
      { isActive: false, updatedBy: new Types.ObjectId(userId) },
      businessId,
    );
  }

  // Transitional optional signature: fails closed if the caller has not
  // yet been migrated. All actual balance reads require business scope.
  async getBalance(id: string, businessId?: string, session?: ClientSession) {
    const scope = this.scope(businessId);
    if (!Types.ObjectId.isValid(id)) throw new Error("Invalid supplier id.");
    const query = Supplier.findOne({ ...scope, _id: id })
      .select("_id supplierCode name openingBalance")
      .lean();
    if (session) query.session(session);
    const supplier = await query.exec();
    if (!supplier) throw new Error("Supplier not found.");
    // scope already validated; use its canonical ObjectId representation.
    const { purchases, payments } = await this.balances(
      scope.businessId.toHexString(),
      [supplier._id],
      session,
    );
    const key = String(supplier._id);
    return {
      supplierId: key,
      supplierCode: supplier.supplierCode,
      supplierName: supplier.name,
      ...this.totals(
        supplier.openingBalance,
        purchases.get(key),
        payments.get(key),
      ),
    };
  }
}
export default new SupplierRepository();
