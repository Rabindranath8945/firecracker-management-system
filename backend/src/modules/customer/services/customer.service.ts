import { Types } from "mongoose";
import CustomerRepository, {
  type CustomerQueryOptions,
} from "../repositories/customer.repository.js";
import SettingsRepository from "../../settings/repositories/settings.repository.js";
import { assertCustomerWorkspace } from "../utils/customer-workspace.js";
import { customerCents } from "../utils/customer-money.js";
import { generateSequenceCode } from "../../../common/utils/generate-code.js";
import {
  createCustomerSchema,
  updateCustomerSchema,
} from "../validators/customer.validator.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import type { CustomerExcelRow } from "../../../common/excel/types/customer-excel-row.types.js";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import { verifyExcelWorkspace } from "../../import-export/helpers/verify-excel-workspace.js";

const normalizeCode = (value: string) => value.trim().toUpperCase();
function duplicateKey(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === 11000
  );
}
function duplicateMobile(error: unknown): boolean {
  if (!duplicateKey(error) || typeof error !== "object" || error === null)
    return false;
  const keyPattern = "keyPattern" in error ? error.keyPattern : undefined;
  return (
    typeof keyPattern === "object" &&
    keyPattern !== null &&
    "mobile" in keyPattern
  );
}
class CustomerService {
  async create(data: unknown, workspace: BusinessWorkspace) {
    const { businessId, userId, ownerId } = assertCustomerWorkspace(workspace);
    const validated = createCustomerSchema.parse(data);
    if (validated.isActive === false && validated.openingBalance > 0) {
      throw new Error("A customer with outstanding due must remain active.");
    }
    if (await CustomerRepository.findByMobile(validated.mobile, businessId)) {
      throw new Error("Mobile number already exists in this business.");
    }
    const prefix = await SettingsRepository.getNumberingPrefixByBusinessId(
      businessId,
      ownerId,
      "customer",
    );
    // The compound unique index is the final concurrency protection.
    // Retry generation when a concurrent create selected the same code.
    for (let attempt = 0; attempt < 5; attempt++) {
      const existing = await CustomerRepository.findCodes(businessId);
      const customerCode = generateSequenceCode(
        existing.map((row) => row.customerCode).filter(Boolean),
        prefix,
      );
      try {
        return await CustomerRepository.create(
          {
            ...validated,
            customerCode,
            createdBy: new Types.ObjectId(userId),
          },
          businessId,
        );
      } catch (error) {
        if (!duplicateKey(error)) throw error;
        if (duplicateMobile(error))
          throw new Error("Mobile number already exists in this business.");
        if (attempt === 4)
          throw new Error(
            "Customer code already exists. Verify business-specific indexes and retry.",
          );
      }
    }
    throw new Error("Unable to allocate customer code.");
  }

  async findByMobiles(mobiles: string[], workspace: BusinessWorkspace) {
    return CustomerRepository.findByMobiles(
      mobiles,
      assertCustomerWorkspace(workspace).businessId,
    );
  }

  async findDuplicateName(name: string, workspace: BusinessWorkspace) {
    return CustomerRepository.findByName(
      name,
      assertCustomerWorkspace(workspace).businessId,
    );
  }

  async findAllForExport(workspace: BusinessWorkspace) {
    return this.exportExcel(workspace);
  }

  async getAll(query: CustomerQueryOptions, workspace: BusinessWorkspace) {
    return CustomerRepository.findAll(
      query,
      assertCustomerWorkspace(workspace).businessId,
    );
  }

  async getById(id: string, workspace: BusinessWorkspace) {
    const customer = await CustomerRepository.findById(
      id,
      assertCustomerWorkspace(workspace).businessId,
    );
    if (!customer) throw new Error("Customer not found.");
    return customer;
  }

  async update(id: string, data: unknown, workspace: BusinessWorkspace) {
    const { businessId, userId } = assertCustomerWorkspace(workspace);
    const validated = updateCustomerSchema.parse(data);
    const customer = await this.getById(id, workspace);
    // openingBalance is already the running receivable. Accept a form which
    // sends the same amount, but never apply it as a normal metadata update.
    if (validated.openingBalance !== undefined) {
      if (
        customerCents(validated.openingBalance) !==
        customerCents(customer.openingBalance)
      ) {
        throw new Error(
          "Customer balance can only be changed through ledger transactions.",
        );
      }
      delete validated.openingBalance;
    }
    if (validated.isActive === false && customer.openingBalance !== 0) {
      throw new Error(
        "Collect outstanding dues before deactivating this customer.",
      );
    }
    if (validated.customerCode !== undefined) {
      validated.customerCode = normalizeCode(validated.customerCode);
      if (
        validated.customerCode !== customer.customerCode &&
        (await CustomerRepository.findByCode(
          validated.customerCode,
          businessId,
        ))
      ) {
        throw new Error("Customer code already exists in this business.");
      }
    }
    if (
      validated.mobile !== undefined &&
      validated.mobile !== customer.mobile &&
      (await CustomerRepository.findByMobile(validated.mobile, businessId))
    ) {
      throw new Error("Mobile number already exists in this business.");
    }
    try {
      const updated = await CustomerRepository.update(
        id,
        { ...validated, updatedBy: new Types.ObjectId(userId) },
        businessId,
      );
      if (!updated)
        throw new Error(
          "Customer not found or balance changed before deactivation.",
        );
      return updated;
    } catch (error) {
      if (duplicateMobile(error))
        throw new Error("Mobile number already exists in this business.");
      if (duplicateKey(error))
        throw new Error("Customer code already exists in this business.");
      throw error;
    }
  }

  async delete(id: string, workspace: BusinessWorkspace) {
    const { businessId, userId } = assertCustomerWorkspace(workspace);
    const existing = await this.getById(id, workspace);
    if (existing.openingBalance !== 0)
      throw new Error(
        "Collect outstanding dues before deactivating this customer.",
      );
    const customer = await CustomerRepository.delete(id, businessId, userId);
    if (!customer)
      throw new Error(
        "Customer not found or balance changed before deactivation.",
      );
    // Deactivate, never physically remove the customer's ledger history.
    return customer;
  }

  async assertExcelAllowed(
    workspace: BusinessWorkspace,
    operation: "import" | "export",
  ) {
    await verifyExcelWorkspace(workspace, "CUSTOMERS");

    const { businessId, ownerId } = assertCustomerWorkspace(workspace);

    const settings = await SettingsRepository.findProductSettingsByBusinessId(
      businessId,
      ownerId,
    );

    if (!settings) {
      throw new ApiError(403, "Settings not found for the selected business.");
    }

    const allowed =
      operation === "import"
        ? settings.dataManagement?.allowImport
        : settings.dataManagement?.allowExport;

    if (allowed !== true) {
      throw new ApiError(
        403,
        `Customer Excel ${operation} is disabled for this business.`,
      );
    }
  }

  async exportExcel(workspace: BusinessWorkspace) {
    await this.assertExcelAllowed(workspace, "export");
    return CustomerRepository.findAllForExport(workspace.businessId);
  }

  async bulkImport(rows: CustomerExcelRow[], workspace: BusinessWorkspace) {
    const { userId, businessId } = assertCustomerWorkspace(workspace);
    await this.assertExcelAllowed(workspace, "import");
    const [existingCustomers, existingMobiles] = await Promise.all([
      CustomerRepository.findByCodes(
        rows.map((row) => normalizeCode(row.customerCode)).filter(Boolean),
        businessId,
      ),
      CustomerRepository.findByMobiles(
        rows.map((row) => row.mobile).filter(Boolean),
        businessId,
      ),
    ]);
    const codes = new Set(existingCustomers.map((row) => row.customerCode));
    const mobiles = new Set(existingMobiles.map((row) => row.mobile));
    const errors: { row: number; field: string; message: string }[] = [];
    let imported = 0;
    for (const [index, row] of rows.entries()) {
      const customerCode = normalizeCode(row.customerCode);
      const parsed = createCustomerSchema.safeParse({ ...row, customerCode });
      if (!customerCode) {
        errors.push({
          row: index + 2,
          field: "customerCode",
          message: "Customer Code is required.",
        });
        continue;
      }
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          errors.push({
            row: index + 2,
            field: String(issue.path[0] ?? "row"),
            message: issue.message,
          });
        }
        continue;
      }
      const validated = parsed.data;
      if (!validated.isActive && validated.openingBalance > 0) {
        errors.push({
          row: index + 2,
          field: "isActive",
          message: "A customer with outstanding due must remain active.",
        });
        continue;
      }
      if (codes.has(customerCode)) {
        errors.push({
          row: index + 2,
          field: "customerCode",
          message: `Customer code '${customerCode}' already exists.`,
        });
        continue;
      }
      if (mobiles.has(validated.mobile)) {
        errors.push({
          row: index + 2,
          field: "mobile",
          message: "Mobile already exists in this business.",
        });
        continue;
      }
      try {
        // Individual insert results make successful/skipped row counts accurate.
        await CustomerRepository.create(
          { ...validated, customerCode, createdBy: new Types.ObjectId(userId) },
          businessId,
        );
        codes.add(customerCode);
        mobiles.add(validated.mobile);
        imported++;
      } catch (error) {
        if (!duplicateKey(error)) {
          // Other database failures must stop import rather than hide uncertainty.
          throw new Error(
            `Customer import interrupted after ${imported} confirmed insert(s). Check existing rows before retrying.`,
          );
        }
        errors.push({
          row: index + 2,
          field: duplicateMobile(error) ? "mobile" : "customerCode",
          message: duplicateMobile(error)
            ? "Mobile already exists in this business."
            : "Duplicate customer code.",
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
export default new CustomerService();
