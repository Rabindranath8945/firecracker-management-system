import { Types, type ClientSession } from "mongoose";
import Customer from "../models/customer.model.js";
import type { ICustomer } from "../interfaces/customer.interface.js";
import { customerScope } from "../utils/customer-workspace.js";
import { customerCents } from "../utils/customer-money.js";

export interface CustomerQueryOptions {
  page?: number;
  limit?: number;
  search?: string;
  sort?: string;
  order?: "asc" | "desc";
  isActive?: boolean;
}
const SORT_FIELDS = new Set([
  "name",
  "customerCode",
  "mobile",
  "email",
  "city",
  "state",
  "openingBalance",
  "creditLimit",
  "createdAt",
  "updatedAt",
]);
const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const code = (value: string) => value.trim().toUpperCase();

class CustomerRepository {
  async create(data: Partial<ICustomer>, businessId: string) {
    return Customer.create({ ...data, ...customerScope(businessId) });
  }
  async find(businessId: string) {
    return Customer.find(customerScope(businessId));
  }
  // Only for a separately authorized whole-business reset, not ordinary CRUD.
  async clearBusinessData(businessId: string) {
    return Customer.deleteMany(customerScope(businessId));
  }
  async findById(id: string, businessId: string, session?: ClientSession) {
    const scope = customerScope(businessId);
    if (!Types.ObjectId.isValid(id)) return null;
    return Customer.findOne({ ...scope, _id: id }).session(session ?? null);
  }
  async findByCode(customerCode: string, businessId: string) {
    return Customer.findOne({
      ...customerScope(businessId),
      customerCode: code(customerCode),
    });
  }
  async findCodes(businessId: string) {
    return Customer.find({
      ...customerScope(businessId),
      customerCode: { $exists: true, $ne: "" },
    }).select("customerCode");
  }
  async findByMobile(mobile: string, businessId: string) {
    return Customer.findOne({
      ...customerScope(businessId),
      mobile: mobile.trim(),
    });
  }
  async findByName(name: string, businessId: string) {
    return Customer.findOne({
      ...customerScope(businessId),
      name: new RegExp(`^${escapeRegex(name.trim())}$`, "i"),
    });
  }
  async findByCodes(customerCodes: string[], businessId: string) {
    return Customer.find({
      ...customerScope(businessId),
      customerCode: { $in: customerCodes.map(code) },
    }).select("customerCode");
  }
  async findByMobiles(mobiles: string[], businessId: string) {
    return Customer.find({
      ...customerScope(businessId),
      mobile: { $in: mobiles.map((value) => value.trim()) },
    }).select("mobile");
  }
  async bulkCreate(customers: Partial<ICustomer>[], businessId: string) {
    const scope = customerScope(businessId);
    return Customer.insertMany(
      customers.map((row) => ({ ...row, ...scope })),
      { ordered: true },
    );
  }
  async findLastCustomer(businessId: string) {
    return Customer.findOne(customerScope(businessId))
      .sort({ createdAt: -1, _id: -1 })
      .select("customerCode");
  }
  async findAll(options: CustomerQueryOptions, businessId: string) {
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
      ...customerScope(businessId),
      isActive,
    };
    if (search?.trim()) {
      const re = new RegExp(escapeRegex(search.trim().slice(0, 120)), "i");
      query.$or = [
        { customerCode: re },
        { name: re },
        { mobile: re },
        { email: re },
      ];
    }
    const [items, total] = await Promise.all([
      Customer.find(query)
        .sort({ [safeSort]: order === "desc" ? -1 : 1, _id: 1 })
        .skip((safePage - 1) * safeLimit)
        .limit(safeLimit)
        .lean()
        .exec(),
      Customer.countDocuments(query),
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
        hasPreviousPage: safePage > 1,
      },
    };
  }

  // The general update path cannot modify openingBalance or ownership.
  async update(id: string, data: Partial<ICustomer>, businessId: string) {
    const scope = customerScope(businessId);
    if (!Types.ObjectId.isValid(id)) return null;
    if (data.openingBalance !== undefined)
      throw new Error("Customer balance requires a ledger transaction.");
    const allowed = [
      "customerCode",
      "name",
      "mobile",
      "alternateMobile",
      "email",
      "gstNo",
      "address",
      "city",
      "state",
      "pinCode",
      "creditLimit",
      "notes",
      "isActive",
      "updatedBy",
    ] as const;
    const changes = Object.fromEntries(
      allowed
        .filter((key) => data[key] !== undefined)
        .map((key) => [key, data[key]]),
    );
    // Match the zero balance atomically so a concurrent sale creating a due
    // cannot leave an inactive customer with newly created receivables.
    return Customer.findOneAndUpdate(
      {
        ...scope,
        _id: id,
        ...(data.isActive === false ? { openingBalance: 0 } : {}),
      },
      { $set: changes },
      { returnDocument: "after", runValidators: true },
    );
  }

  // Compare-and-set inside the same transaction that records payment history.
  async setBalanceInTransaction(
    id: string,
    businessId: string,
    previous: number,
    next: number,
    userId: string,
    session: ClientSession,
  ) {
    const scope = customerScope(businessId);
    if (
      !session.inTransaction() ||
      !Types.ObjectId.isValid(id) ||
      !Types.ObjectId.isValid(userId)
    ) {
      throw new Error("Verified customer ledger transaction required.");
    }
    customerCents(previous);
    customerCents(next);
    const result = await Customer.updateOne(
      { ...scope, _id: id, openingBalance: previous, isActive: true },
      { $set: { openingBalance: next, updatedBy: new Types.ObjectId(userId) } },
      { session, runValidators: true },
    );
    if (result.matchedCount !== 1)
      throw new Error("Customer balance changed during payment.");
  }
  // Retain a scoped transactional increment for internal callers only.
  async increaseBalance(
    id: string,
    amount: number,
    session: ClientSession,
    businessId: string,
  ) {
    if (!session.inTransaction())
      throw new Error("Customer ledger transaction required.");
    const customer = await this.findById(id, businessId, session);
    if (!customer?.isActive) throw new Error("Customer not found or inactive.");
    const next = customerCents(customer.openingBalance) + customerCents(amount);
    if (!Number.isSafeInteger(next))
      throw new Error("Customer balance exceeds supported range.");
    const result = await Customer.findOneAndUpdate(
      {
        ...customerScope(businessId),
        _id: id,
        openingBalance: customer.openingBalance,
        isActive: true,
      },
      { $set: { openingBalance: next / 100 } },
      { returnDocument: "after", runValidators: true, session },
    );
    if (!result)
      throw new Error("Customer balance changed during transaction.");
    return result;
  }
  async delete(id: string, businessId: string, userId: string) {
    if (!Types.ObjectId.isValid(userId)) throw new Error("Invalid user.");
    return this.update(
      id,
      { isActive: false, updatedBy: new Types.ObjectId(userId) },
      businessId,
    );
  }
  async findAllForExport(businessId: string) {
    return Customer.find({ ...customerScope(businessId), isActive: true })
      .sort({ name: 1, _id: 1 })
      .lean()
      .exec();
  }
}
export default new CustomerRepository();
