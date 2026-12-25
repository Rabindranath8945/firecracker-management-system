import {
  isExcelMoney,
  parseOptionalExcelMoney,
} from "../../../common/excel/utils/excel-money.js";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import {
  verifyExcelWorkspace,
  assertExcelRows,
} from "../../import-export/helpers/verify-excel-workspace.js";
import { Types } from "mongoose";
import SupplierRepository, {
  type SupplierQueryOptions,
} from "../repositories/supplier.repository.js";
import SettingsRepository from "../../settings/repositories/settings.repository.js";
import { generateSequenceCode } from "../../../common/utils/generate-code.js";
import {
  createSupplierSchema,
  updateSupplierSchema,
} from "../validators/supplier.validator.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import type { SupplierExcelRow } from "../../../common/excel/types/supplier-excel-row.types.js";

const normalizeCode = (value: unknown) =>
  typeof value === "string" ? value.trim().toUpperCase() : "";
function duplicateKey(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === 11000
  );
}
function assertWorkspace(workspace: BusinessWorkspace) {
  if (
    !workspace ||
    !Types.ObjectId.isValid(workspace.userId) ||
    !Types.ObjectId.isValid(workspace.businessId) ||
    !Types.ObjectId.isValid(workspace.ownerId)
  ) {
    throw new Error("Verified business workspace required.");
  }
  return workspace;
}

class SupplierService {
  async create(data: unknown, workspace: BusinessWorkspace) {
    const { businessId, userId, ownerId } = assertWorkspace(workspace);
    const validated = createSupplierSchema.parse(data);
    if (await SupplierRepository.findByMobile(validated.mobile, businessId)) {
      throw new Error("Mobile number already exists in this business.");
    }
    const prefix = await SettingsRepository.getNumberingPrefixByBusinessId(
      businessId,
      ownerId,
      "supplier",
    );
    // The compound unique index is the final concurrency protection.
    // Retry generation when a concurrent create selected the same code.
    for (let attempt = 0; attempt < 5; attempt++) {
      const existing = await SupplierRepository.findCodes(businessId);
      const supplierCode = generateSequenceCode(
        existing.map((row) => row.supplierCode).filter(Boolean),
        prefix,
      );
      try {
        return await SupplierRepository.create(
          {
            ...validated,
            supplierCode,
            createdBy: new Types.ObjectId(userId),
          },
          businessId,
        );
      } catch (error) {
        if (!duplicateKey(error)) throw error;
        if (attempt === 4)
          throw new Error(
            "Supplier code already exists. Verify business-specific indexes and retry.",
          );
      }
    }
    throw new Error("Unable to allocate supplier code.");
  }

  async getAll(query: SupplierQueryOptions, workspace: BusinessWorkspace) {
    return SupplierRepository.findAll(
      query,
      assertWorkspace(workspace).businessId,
    );
  }

  async getById(id: string, workspace: BusinessWorkspace) {
    const supplier = await SupplierRepository.findById(
      id,
      assertWorkspace(workspace).businessId,
    );
    if (!supplier) throw new Error("Supplier not found.");
    return supplier;
  }

  async getBalance(id: string, workspace: BusinessWorkspace) {
    return SupplierRepository.getBalance(
      id,
      assertWorkspace(workspace).businessId,
    );
  }

  async update(id: string, data: unknown, workspace: BusinessWorkspace) {
    const { businessId, userId } = assertWorkspace(workspace);
    const validated = updateSupplierSchema.parse(data);
    const supplier = await this.getById(id, workspace);
    if (validated.supplierCode !== undefined) {
      validated.supplierCode = normalizeCode(validated.supplierCode);
      if (
        validated.supplierCode !== supplier.supplierCode &&
        (await SupplierRepository.findByCode(
          validated.supplierCode,
          businessId,
        ))
      ) {
        throw new Error("Supplier code already exists in this business.");
      }
    }
    if (
      validated.mobile !== undefined &&
      validated.mobile !== supplier.mobile &&
      (await SupplierRepository.findByMobile(validated.mobile, businessId))
    ) {
      throw new Error("Mobile number already exists in this business.");
    }
    try {
      const updated = await SupplierRepository.update(
        id,
        { ...validated, updatedBy: new Types.ObjectId(userId) },
        businessId,
      );
      if (!updated) throw new Error("Supplier not found.");
      return updated;
    } catch (error) {
      if (duplicateKey(error))
        throw new Error("Supplier code already exists in this business.");
      throw error;
    }
  }

  async delete(id: string, workspace: BusinessWorkspace) {
    const { businessId, userId } = assertWorkspace(workspace);
    const supplier = await SupplierRepository.delete(id, businessId, userId);
    if (!supplier) throw new Error("Supplier not found.");
    // Deactivate, never physically remove the supplier's ledger history.
    return supplier;
  }

  async assertExcelAllowed(
    workspace: BusinessWorkspace,
    operation: "import" | "export",
  ) {
    await verifyExcelWorkspace(workspace, "SUPPLIERS");
    const { businessId, ownerId } = assertWorkspace(workspace);
    const settings = await SettingsRepository.findProductSettingsByBusinessId(
      businessId,
      ownerId,
    );
    if (!settings)
      throw new ApiError(403, "Settings not found for the selected business.");
    const allowed =
      operation === "import"
        ? settings.dataManagement?.allowImport
        : settings.dataManagement?.allowExport;
    if (allowed !== true)
      throw new ApiError(
        403,
        `Supplier Excel ${operation} is disabled for this business.`,
      );
  }

  async exportExcel(workspace: BusinessWorkspace) {
    await this.assertExcelAllowed(workspace, "export");
    return SupplierRepository.findAllForExport(workspace.businessId);
  }

  async bulkImport(rows: SupplierExcelRow[], workspace: BusinessWorkspace) {
    const { userId, businessId } = assertWorkspace(workspace);
    await this.assertExcelAllowed(workspace, "import");
    assertExcelRows(rows);
    const [existingSuppliers, existingMobiles] = await Promise.all([
      SupplierRepository.findByCodes(
        rows.map((row) => normalizeCode(row.supplierCode)).filter(Boolean),
        businessId,
      ),
      SupplierRepository.findByMobiles(
        rows
          .map((row) =>
            typeof row.mobile === "string" ? row.mobile.trim() : "",
          )
          .filter(Boolean),
        businessId,
      ),
    ]);
    const codes = new Set(existingSuppliers.map((row) => row.supplierCode));
    const mobiles = new Set(existingMobiles.map((row) => row.mobile));
    const errors: { row: number; field: string; message: string }[] = [];
    let imported = 0;
    for (const [index, row] of rows.entries()) {
      const supplierCode = normalizeCode(row.supplierCode);
      const parsed = createSupplierSchema.safeParse({
        ...row,
        supplierCode,
        openingBalance: parseOptionalExcelMoney(row.openingBalance),
      });
      if (!supplierCode) {
        errors.push({
          row: index + 2,
          field: "supplierCode",
          message: "Supplier Code is required.",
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
      if (!isExcelMoney(validated.openingBalance)) {
        errors.push({
          row: index + 2,
          field: "openingBalance",
          message:
            "Opening balance must be a valid nonnegative amount in paise.",
        });
        continue;
      }
      validated.openingBalance =
        Math.round(validated.openingBalance * 100) / 100;

      if (codes.has(supplierCode)) {
        errors.push({
          row: index + 2,
          field: "supplierCode",
          message: `Supplier code '${supplierCode}' already exists.`,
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
        await SupplierRepository.create(
          { ...validated, supplierCode, createdBy: new Types.ObjectId(userId) },
          businessId,
        );
        codes.add(supplierCode);
        mobiles.add(validated.mobile);
        imported++;
      } catch (error) {
        if (!duplicateKey(error)) {
          // Other database failures must stop import rather than hide uncertainty.
          throw new Error(
            `Supplier import interrupted after ${imported} confirmed insert(s). Check existing rows before retrying.`,
          );
        }
        errors.push({
          row: index + 2,
          field: "supplierCode",
          message: "Duplicate supplier code.",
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
export default new SupplierService();
