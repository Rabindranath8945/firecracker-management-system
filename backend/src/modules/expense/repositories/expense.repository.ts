import { Types } from "mongoose";
import Expense from "../models/expense.model.js";
import type { IExpense } from "../interfaces/expense.interface.js";
import { expenseScope } from "../utils/expense-workspace.js";
import { normalizeExpenseNo } from "../utils/expense-values.js";

export interface ExpenseQueryOptions {
  page?: number;
  limit?: number;
  search?: string;
  category?: string;
  paymentMethod?: string;
  isActive?: boolean;
  sort?: string;
  order?: "asc" | "desc";
}

const SORT_FIELDS = new Set([
  "expenseNo",
  "title",
  "category",
  "amount",
  "paymentMethod",
  "expenseDate",
  "createdAt",
  "updatedAt",
]);
const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

class ExpenseRepository {
  async create(data: Partial<IExpense>, businessId: string) {
    return Expense.create({ ...data, ...expenseScope(businessId) });
  }
  async find(businessId: string) {
    return Expense.find(expenseScope(businessId));
  }
  // Only for a separately authorized whole-business reset, never normal CRUD.
  async clearBusinessData(businessId: string) {
    return Expense.deleteMany(expenseScope(businessId));
  }
  async findById(id: string, businessId: string) {
    const scope = expenseScope(businessId);
    if (!Types.ObjectId.isValid(id)) return null;
    return Expense.findOne({ ...scope, _id: id });
  }
  async findByExpenseNo(expenseNo: string, businessId: string) {
    return Expense.findOne({
      ...expenseScope(businessId),
      expenseNo: normalizeExpenseNo(expenseNo),
    });
  }
  async findCodes(businessId: string) {
    return Expense.find({
      ...expenseScope(businessId),
      expenseNo: { $exists: true, $ne: "" },
    }).select("expenseNo");
  }
  async findAll(options: ExpenseQueryOptions, businessId: string) {
    const {
      page = 1,
      limit = 20,
      search,
      category,
      paymentMethod,
      isActive = true,
      sort = "expenseDate",
      order = "desc",
    } = options;
    const safePage =
      Number.isSafeInteger(page) && page > 0 ? Math.min(page, 1000000) : 1;
    const safeLimit =
      Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, 100) : 20;
    const safeSort = SORT_FIELDS.has(sort) ? sort : "expenseDate";
    const query: Record<string, unknown> = {
      ...expenseScope(businessId),
      isActive,
    };
    if (search?.trim()) {
      const re = new RegExp(escapeRegex(search.trim().slice(0, 120)), "i");
      query.$or = [{ expenseNo: re }, { title: re }];
    }
    if (category) query.category = category;
    if (paymentMethod) query.paymentMethod = paymentMethod;
    const [items, total] = await Promise.all([
      Expense.find(query)
        .sort({ [safeSort]: order === "asc" ? 1 : -1, _id: 1 })
        .skip((safePage - 1) * safeLimit)
        .limit(safeLimit)
        .lean()
        .exec(),
      Expense.countDocuments(query),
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
  async update(id: string, data: Partial<IExpense>, businessId: string) {
    const scope = expenseScope(businessId);
    if (!Types.ObjectId.isValid(id)) return null;
    const allowed = [
      "expenseNo",
      "title",
      "category",
      "amount",
      "paymentMethod",
      "expenseDate",
      "notes",
      "isActive",
      "updatedBy",
    ] as const;
    const changes = Object.fromEntries(
      allowed
        .filter((key) => data[key] !== undefined)
        .map((key) => [key, data[key]]),
    );
    return Expense.findOneAndUpdate(
      { ...scope, _id: id },
      { $set: changes },
      { returnDocument: "after", runValidators: true },
    );
  }
  async delete(id: string, businessId: string, userId: string) {
    if (!Types.ObjectId.isValid(userId)) throw new Error("Invalid user.");
    // Preserve expense history and the original number for audit.
    return this.update(
      id,
      { isActive: false, updatedBy: new Types.ObjectId(userId) },
      businessId,
    );
  }
  async findAllForExport(businessId: string) {
    return Expense.find({ ...expenseScope(businessId), isActive: true })
      .sort({ expenseDate: -1, _id: 1 })
      .lean()
      .exec();
  }
  async bulkCreate(expenses: Partial<IExpense>[], businessId: string) {
    const scope = expenseScope(businessId);
    return Expense.insertMany(
      expenses.map((row) => ({ ...row, ...scope })),
      { ordered: true },
    );
  }
  async findByExpenseNos(expenseNos: string[], businessId: string) {
    return Expense.find({
      ...expenseScope(businessId),
      expenseNo: { $in: expenseNos.map(normalizeExpenseNo) },
    }).select("expenseNo");
  }
}
export default new ExpenseRepository();
