import { ApiError } from "../../../common/errors/ApiErrors.js";
import {
  verifyExcelWorkspace,
  assertExcelRows,
} from "../../import-export/helpers/verify-excel-workspace.js";
import { Types, type ClientSession } from "mongoose";
import Expense from "../models/expense.model.js";
import Settings from "../../settings/models/settings.model.js";
import { settingsScopeForBusiness } from "../../settings/helpers/settings-scope.js";
import ExpenseRepository, {
  type ExpenseQueryOptions,
} from "../repositories/expense.repository.js";
import SettingsRepository from "../../settings/repositories/settings.repository.js";
import { generateSequenceCode } from "../../../common/utils/generate-code.js";
import {
  createExpenseSchema,
  updateExpenseSchema,
} from "../validators/expense.validator.js";
import type { ExpenseExcelRow } from "../../../common/excel/types/expense-excel-row.types.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import { assertExpenseWorkspace } from "../utils/expense-workspace.js";
import { normalizeExpenseNo } from "../utils/expense-values.js";
import {
  EXPENSE_CATEGORIES,
  EXPENSE_PAYMENT_METHODS,
} from "../constants/expense.constants.js";

function duplicateKey(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === 11000
  );
}

class ExpenseService {
  async create(data: unknown, workspace: BusinessWorkspace) {
    const { businessId, userId, ownerId } = assertExpenseWorkspace(workspace);
    const validated = createExpenseSchema.parse(data);
    const creator = new Types.ObjectId(userId);
    const supplied = validated.expenseNo;
    if (supplied) {
      if (await ExpenseRepository.findByExpenseNo(supplied, businessId))
        throw new Error("Expense number already exists in this business.");
      try {
        return await ExpenseRepository.create(
          { ...validated, expenseNo: supplied, createdBy: creator },
          businessId,
        );
      } catch (error) {
        if (duplicateKey(error))
          throw new Error("Expense number already exists in this business.");
        throw error;
      }
    }
    const prefix = await SettingsRepository.getNumberingPrefixByBusinessId(
      businessId,
      ownerId,
      "expense",
    );
    for (let attempt = 0; attempt < 5; attempt++) {
      const existing = await ExpenseRepository.findCodes(businessId);
      const expenseNo = generateSequenceCode(
        existing.map((row) => row.expenseNo).filter(Boolean),
        prefix,
      );
      try {
        return await ExpenseRepository.create(
          { ...validated, expenseNo, createdBy: creator },
          businessId,
        );
      } catch (error) {
        if (!duplicateKey(error)) throw error;
        if (attempt === 4)
          throw new Error(
            "Unable to allocate expense number. Verify business-specific indexes and retry.",
          );
      }
    }
    throw new Error("Unable to allocate expense number.");
  }
  // Atomic with sync receipt; no independent write or supplied numbering.
  async createForSync(
    data: unknown,
    workspace: BusinessWorkspace,
    session: ClientSession,
  ) {
    if (!session.inTransaction())
      throw new Error("Active expense transaction required.");
    const { businessId, userId, ownerId } = assertExpenseWorkspace(workspace);
    const validated = createExpenseSchema
      .omit({ expenseNo: true, isActive: true })
      .strict()
      .parse(data);
    const settings = await Settings.findOne(
      await settingsScopeForBusiness(businessId, ownerId, session),
    )
      .session(session)
      .exec();
    const prefix = settings?.numbering?.expense;
    if (typeof prefix !== "string" || !prefix.trim())
      throw new Error("Expense numbering configuration missing.");
    const codes = await Expense.find({ businessId })
      .select("expenseNo")
      .session(session)
      .lean();
    const expenseNo = generateSequenceCode(
      codes.map((row) => row.expenseNo),
      prefix,
    );
    const [created] = await Expense.create(
      [
        {
          ...validated,
          expenseNo,
          businessId: new Types.ObjectId(businessId),
          createdBy: new Types.ObjectId(userId),
          isActive: true,
        },
      ],
      { session },
    );
    if (!created) throw new Error("Expense not created.");
    return created;
  }

  async getAll(options: ExpenseQueryOptions, workspace: BusinessWorkspace) {
    const { businessId } = assertExpenseWorkspace(workspace);
    if (
      options.category &&
      !(EXPENSE_CATEGORIES as readonly string[]).includes(options.category)
    )
      throw new Error("Invalid expense category.");
    if (
      options.paymentMethod &&
      !(EXPENSE_PAYMENT_METHODS as readonly string[]).includes(
        options.paymentMethod,
      )
    )
      throw new Error("Invalid payment method.");
    return ExpenseRepository.findAll(options, businessId);
  }
  async getById(id: string, workspace: BusinessWorkspace) {
    const { businessId } = assertExpenseWorkspace(workspace);
    const expense = await ExpenseRepository.findById(id, businessId);
    if (!expense) throw new Error("Expense not found.");
    return expense;
  }
  async update(id: string, data: unknown, workspace: BusinessWorkspace) {
    const { businessId, userId } = assertExpenseWorkspace(workspace);
    const validated = updateExpenseSchema.parse(data);
    const existing = await this.getById(id, workspace);
    if (
      validated.expenseNo !== undefined &&
      validated.expenseNo !== existing.expenseNo &&
      (await ExpenseRepository.findByExpenseNo(validated.expenseNo, businessId))
    ) {
      throw new Error("Expense number already exists in this business.");
    }
    try {
      const expense = await ExpenseRepository.update(
        id,
        { ...validated, updatedBy: new Types.ObjectId(userId) },
        businessId,
      );
      if (!expense) throw new Error("Expense not found.");
      return expense;
    } catch (error) {
      if (duplicateKey(error))
        throw new Error("Expense number already exists in this business.");
      throw error;
    }
  }
  async delete(id: string, workspace: BusinessWorkspace) {
    const { businessId, userId } = assertExpenseWorkspace(workspace);
    const expense = await ExpenseRepository.delete(id, businessId, userId);
    if (!expense) throw new Error("Expense not found.");
    return expense;
  }
  async assertExcelAllowed(
    workspace: BusinessWorkspace,
    operation: "import" | "export",
  ) {
    await verifyExcelWorkspace(workspace, "EXPENSES");
    const { businessId, ownerId } = assertExpenseWorkspace(workspace);
    const settings = await SettingsRepository.findProductSettingsByBusinessId(
      businessId,
      ownerId,
    );
    const allowed =
      operation === "import"
        ? settings?.dataManagement?.allowImport
        : settings?.dataManagement?.allowExport;
    if (allowed !== true)
      throw new ApiError(
        403,
        `Expense Excel ${operation} is disabled for this business.`,
      );
  }
  async exportExcel(workspace: BusinessWorkspace) {
    await this.assertExcelAllowed(workspace, "export");
    return ExpenseRepository.findAllForExport(workspace.businessId);
  }
  async bulkImport(rows: ExpenseExcelRow[], workspace: BusinessWorkspace) {
    const { businessId, userId } = assertExpenseWorkspace(workspace);
    await this.assertExcelAllowed(workspace, "import");
    assertExcelRows(rows);
    const existing = await ExpenseRepository.findByExpenseNos(
      rows
        .map((row) =>
          typeof row.expenseNo === "string"
            ? normalizeExpenseNo(row.expenseNo)
            : "",
        )
        .filter(Boolean),
      businessId,
    );
    const codes = new Set(existing.map((expense) => expense.expenseNo));
    const errors: { row: number; field: string; message: string }[] = [];
    let imported = 0;
    for (const [index, row] of rows.entries()) {
      const expenseNo =
        typeof row.expenseNo === "string"
          ? normalizeExpenseNo(row.expenseNo)
          : "";
      const parsed = createExpenseSchema.safeParse({ ...row, expenseNo });
      if (!expenseNo) {
        errors.push({
          row: index + 2,
          field: "expenseNo",
          message: "Expense No is required.",
        });
        continue;
      }
      if (!parsed.success) {
        for (const issue of parsed.error.issues)
          errors.push({
            row: index + 2,
            field: String(issue.path[0] ?? "row"),
            message: issue.message,
          });
        continue;
      }
      if (codes.has(expenseNo)) {
        errors.push({
          row: index + 2,
          field: "expenseNo",
          message: "Expense number already exists in this business.",
        });
        continue;
      }
      try {
        // Report only confirmed insertions. Unique compound index also
        // protects against a concurrent create or import.
        await ExpenseRepository.create(
          { ...parsed.data, expenseNo, createdBy: new Types.ObjectId(userId) },
          businessId,
        );
        codes.add(expenseNo);
        imported++;
      } catch (error) {
        if (!duplicateKey(error))
          throw new Error(
            `Expense import interrupted after ${imported} confirmed insert(s). Check existing rows before retrying.`,
          );
        errors.push({
          row: index + 2,
          field: "expenseNo",
          message: "Duplicate expense number.",
        });
      }
    }
    return {
      success: errors.length === 0,
      total: rows.length,
      imported,
      skipped: rows.length - imported,
      errors,
    };
  }
}
export default new ExpenseService();
