import { Types } from "mongoose";

import ProductRepository from "../repositories/product.repository.js";

import CategoryRepository from "../../category/repositories/category.repository.js";

import SubCategoryRepository from "../../sub-category/repositories/sub-category.repository.js";

import SettingsRepository from "../../settings/repositories/settings.repository.js";

import Business from "../../business/models/business.model.js";

import Category from "../../category/models/category.model.js";

import SubCategory from "../../sub-category/models/sub-category.model.js";

import {
  resolveBusinessWorkspace,
  type BusinessWorkspace,
} from "../../business/utils/resolve-business-workspace.js";

import type {
  BusinessProductQueryOptions,
  CreateProductData,
  UpdateProductData,
} from "../repositories/product.repository.js";

import type { ProductExcelRow } from "../../../common/excel/types/excel-row.types.js";

import type {
  CreateProductDto,
  UpdateProductDto,
} from "../validators/product.validator.js";

import { generateSequenceCode } from "../../../common/utils/generate-code.js";

/* ========================================================================== */
/* TYPES                                                                      */
/* ========================================================================== */

export type ProductQuery = BusinessProductQueryOptions;

type ProductCreateInput = Omit<CreateProductDto, "productCode">;

type ProductUpdateInput = Omit<UpdateProductDto, "productCode">;

interface ProductImportError {
  row: number;

  field: string;

  message: string;
}

interface ProductBusinessSettings {
  prefix: string;

  defaultGST: number;

  allowImport: boolean;

  allowExport: boolean;
}

/* ========================================================================== */
/* SERVICE ERROR                                                              */
/* ========================================================================== */

export class ProductServiceError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);

    this.name = "ProductServiceError";
  }
}

/* ========================================================================== */
/* PRODUCT SERVICE                                                            */
/* ========================================================================== */

class ProductService {
  /* ======================================================================== */
  /* VALIDATION HELPERS                                                       */
  /* ======================================================================== */

  private validateObjectId(value: string, field: string): Types.ObjectId {
    if (typeof value !== "string" || !/^[a-fA-F0-9]{24}$/.test(value)) {
      throw new ProductServiceError(400, `Invalid ${field}.`);
    }

    return new Types.ObjectId(value);
  }

  private validateWorkspace(workspace: BusinessWorkspace): void {
    if (
      !workspace ||
      !/^[a-fA-F0-9]{24}$/.test(workspace.userId ?? "") ||
      !/^[a-fA-F0-9]{24}$/.test(workspace.businessId ?? "") ||
      !/^[a-fA-F0-9]{24}$/.test(workspace.ownerId ?? "")
    ) {
      throw new ProductServiceError(403, "Invalid business workspace.");
    }
  }

  // Recheck the active workspace at the service boundary, not just the HTTP route.
  private async assertImportExportAccess(
    workspace: BusinessWorkspace,
  ): Promise<void> {
    this.validateWorkspace(workspace);
    const verified = await resolveBusinessWorkspace(
      workspace.userId,
      "PRODUCTS",
    );
    if (
      !verified ||
      verified.businessId !== workspace.businessId ||
      verified.ownerId !== workspace.ownerId ||
      verified.userId !== workspace.userId
    ) {
      throw new ProductServiceError(
        403,
        "Product import/export business access denied.",
      );
    }
  }

  private validateNumber(
    value: number,
    field: string,
    max = Number.MAX_VALUE,
  ): void {
    if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      value < 0 ||
      value > max
    ) {
      throw new ProductServiceError(400, `Invalid ${field}.`);
    }
  }

  private validateName(value: string): string {
    if (typeof value !== "string") {
      throw new ProductServiceError(400, "Product name is required.");
    }

    const name = value.trim();

    if (name.length < 2 || name.length > 150) {
      throw new ProductServiceError(
        400,
        "Product name must contain 2 to 150 characters.",
      );
    }

    return name;
  }

  private validateUnit(value: string): string {
    if (typeof value !== "string" || !value.trim()) {
      throw new ProductServiceError(400, "Product unit is required.");
    }

    return value.trim().toUpperCase();
  }

  private normalizeName(value: string): string {
    return value.trim().toLowerCase();
  }

  private normalizeBarcode(value?: string): string | undefined {
    return value?.trim() || undefined;
  }

  private isDuplicateError(error: unknown): boolean {
    return (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === 11000
    );
  }

  private handleWriteError(error: unknown): never {
    if (this.isDuplicateError(error)) {
      throw new ProductServiceError(
        409,
        "Product code, barcode or name conflicts with an existing record.",
      );
    }

    throw error;
  }

  /* ======================================================================== */
  /* BUSINESS SETTINGS                                                        */
  /* ======================================================================== */

  private async getBusinessSettings(
    workspace: BusinessWorkspace,
  ): Promise<ProductBusinessSettings> {
    this.validateWorkspace(workspace);

    const business = await Business.findOne({
      _id: workspace.businessId,

      owner: workspace.ownerId,

      isActive: true,

      status: "ACTIVE",
    })
      .select("businessId")
      .lean()
      .exec();

    if (!business) {
      throw new ProductServiceError(403, "Business is unavailable.");
    }

    const settings = await SettingsRepository.findProductSettingsByBusinessId(
      workspace.businessId,
      workspace.ownerId,
    );

    if (!settings) {
      throw new ProductServiceError(
        409,
        "Settings are not configured for the selected business.",
      );
    }

    const prefix = settings.numbering?.product?.trim().toUpperCase();

    if (!prefix) {
      throw new ProductServiceError(
        409,
        "Product numbering prefix is not configured.",
      );
    }

    const defaultGST = settings.tax?.enabled
      ? Number(settings.tax.defaultGST ?? 0)
      : 0;

    if (!Number.isFinite(defaultGST) || defaultGST < 0 || defaultGST > 100) {
      throw new ProductServiceError(409, "Business GST settings are invalid.");
    }

    return {
      prefix,

      defaultGST,

      allowImport: settings.dataManagement?.allowImport === true,

      allowExport: settings.dataManagement?.allowExport === true,
    };
  }

  /* ======================================================================== */
  /* CATEGORY AND SUBCATEGORY VALIDATION                                      */
  /* ======================================================================== */

  private async validateCategoryAndSubCategory(
    workspace: BusinessWorkspace,

    categoryId?: string,

    subCategoryId?: string,

    requireActive = true,
  ): Promise<void> {
    if (subCategoryId && !categoryId) {
      throw new ProductServiceError(
        400,
        "Category is required when selecting a Subcategory.",
      );
    }

    if (categoryId) {
      this.validateObjectId(categoryId, "category ID");

      const category = await CategoryRepository.findByIdInBusiness(
        categoryId,

        workspace.businessId,
      );

      if (!category) {
        throw new ProductServiceError(404, "Category not found.");
      }

      if (requireActive && !category.isActive) {
        throw new ProductServiceError(409, "Selected Category is inactive.");
      }
    }

    if (subCategoryId) {
      this.validateObjectId(subCategoryId, "subcategory ID");

      const subCategory = await SubCategoryRepository.findByIdInBusiness(
        subCategoryId,

        workspace.businessId,
      );

      if (!subCategory) {
        throw new ProductServiceError(404, "Subcategory not found.");
      }

      if (requireActive && !subCategory.isActive) {
        throw new ProductServiceError(409, "Selected Subcategory is inactive.");
      }

      const parentId =
        subCategory.populated("category") ?? subCategory.category;

      if (
        !(parentId instanceof Types.ObjectId) ||
        !parentId.equals(categoryId)
      ) {
        throw new ProductServiceError(
          409,
          "Selected Subcategory does not belong to the selected Category.",
        );
      }
    }
  }

  /* ======================================================================== */
  /* PRODUCT NUMBERING                                                        */
  /* ======================================================================== */

  private async generateProductCode(
    prefix: string,
    businessId: string,
  ): Promise<string> {
    const products = await ProductRepository.findCodesInBusiness(businessId);

    const codes = products
      .map((product) => product.productCode)
      .filter(
        (code): code is string =>
          typeof code === "string" && Boolean(code.trim()),
      );

    return generateSequenceCode(
      codes,

      prefix,
    );
  }

  /* ======================================================================== */
  /* DUPLICATE VALIDATION                                                     */
  /* ======================================================================== */

  private async validateDuplicateName(
    workspace: BusinessWorkspace,

    name: string,

    categoryId?: string,

    subCategoryId?: string,

    excludeId?: string,
  ): Promise<void> {
    const existing = await ProductRepository.findByNameInBusiness(
      name,

      workspace.businessId,

      categoryId,

      subCategoryId,
    );

    if (existing && String(existing._id) !== excludeId) {
      throw new ProductServiceError(
        409,
        "A Product with this name already exists in the selected Category and Subcategory.",
      );
    }
  }

  private async validateDuplicateBarcode(
    workspace: BusinessWorkspace,

    barcode?: string,

    excludeId?: string,
  ): Promise<void> {
    if (!barcode) {
      return;
    }

    const existing = await ProductRepository.findByBarcodeInBusiness(
      barcode,
      workspace.businessId,
    );

    if (existing && String(existing._id) !== excludeId) {
      throw new ProductServiceError(409, "Barcode is already in use.");
    }
  }

  /* ======================================================================== */
  /* CREATE PRODUCT                                                           */
  /* ======================================================================== */

  async create(
    data: ProductCreateInput,

    workspace: BusinessWorkspace,
  ) {
    this.validateWorkspace(workspace);

    const name = this.validateName(data.name);

    const unit = this.validateUnit(data.unit);

    const barcode = this.normalizeBarcode(data.barcode);

    this.validateNumber(data.purchasePrice, "purchase price");

    this.validateNumber(data.sellingPrice, "selling price");

    this.validateNumber(data.stock ?? 0, "opening stock");

    this.validateNumber(data.minimumStock ?? 0, "minimum stock");

    await this.validateCategoryAndSubCategory(
      workspace,

      data.category,

      data.subCategory,
    );

    await this.validateDuplicateName(
      workspace,

      name,

      data.category,

      data.subCategory,
    );

    await this.validateDuplicateBarcode(workspace, barcode);

    const settings = await this.getBusinessSettings(workspace);

    const tax = data.tax ?? settings.defaultGST;

    this.validateNumber(tax, "GST", 100);

    const productCode = await this.generateProductCode(
      settings.prefix,
      workspace.businessId,
    );

    const product: CreateProductData = {
      productCode,

      name,

      category: data.category ? new Types.ObjectId(data.category) : undefined,

      subCategory: data.subCategory
        ? new Types.ObjectId(data.subCategory)
        : undefined,

      barcode,

      hsnCode: data.hsnCode ?? "",

      brand: data.brand ?? "",

      unit,

      purchasePrice: data.purchasePrice,

      sellingPrice: data.sellingPrice,

      stock: data.stock ?? 0,

      minimumStock: data.minimumStock ?? 0,

      tax,

      description: data.description ?? "",

      image: data.image ?? "",

      isActive: data.isActive ?? true,

      createdBy: new Types.ObjectId(workspace.userId),
    };

    try {
      return await ProductRepository.createInBusiness(
        workspace.businessId,

        product,
      );
    } catch (error) {
      this.handleWriteError(error);
    }
  }

  /* ======================================================================== */
  /* GET ALL PRODUCTS                                                         */
  /* ======================================================================== */

  async getAll(
    query: ProductQuery,

    workspace: BusinessWorkspace,
  ) {
    this.validateWorkspace(workspace);

    await this.validateCategoryAndSubCategory(
      workspace,

      query.category,

      query.category ? query.subCategory : undefined,

      false,
    );

    /*
     * A standalone Subcategory filter is allowed.
     */

    if (query.subCategory && !query.category) {
      this.validateObjectId(
        query.subCategory,

        "subcategory ID",
      );

      const subCategory = await SubCategoryRepository.findByIdInBusiness(
        query.subCategory,

        workspace.businessId,
      );

      if (!subCategory) {
        throw new ProductServiceError(404, "Subcategory not found.");
      }
    }

    return ProductRepository.findAllInBusiness(
      workspace.businessId,

      {
        page: query.page ?? 1,

        limit: query.limit ?? 20,

        search: query.search,

        sort: query.sort ?? "NAME_ASC",

        category: query.category,

        subCategory: query.subCategory,

        isActive: query.isActive,

        includeInactive: query.includeInactive,

        stock: query.stock,

        minPrice: query.minPrice,

        maxPrice: query.maxPrice,
      },
    );
  }

  /* ======================================================================== */
  /* GET PRODUCT BY ID                                                        */
  /* ======================================================================== */

  async getById(
    id: string,

    workspace: BusinessWorkspace,
  ) {
    this.validateWorkspace(workspace);

    this.validateObjectId(id, "product ID");

    const product = await ProductRepository.findByIdInBusiness(
      id,

      workspace.businessId,
    );

    if (!product) {
      throw new ProductServiceError(404, "Product not found.");
    }

    return product;
  }

  /* ======================================================================== */
  /* GET NEXT PRODUCT CODE                                                    */
  /* ======================================================================== */

  async getNextCode(workspace: BusinessWorkspace) {
    const settings = await this.getBusinessSettings(workspace);

    return this.generateProductCode(settings.prefix, workspace.businessId);
  }

  /* ======================================================================== */
  /* UPDATE PRODUCT                                                           */
  /* ======================================================================== */

  async update(
    id: string,

    data: ProductUpdateInput,

    workspace: BusinessWorkspace,
  ) {
    const existing = await this.getById(
      id,

      workspace,
    );

    /*
     * Stock cannot be overwritten through
     * normal Product editing.
     */

    if (data.stock !== undefined && data.stock !== existing.stock) {
      throw new ProductServiceError(
        409,
        "Use an inventory adjustment operation to change stock.",
      );
    }

    const existingCategory =
      existing.populated("category") ?? existing.category;

    const existingSubCategory =
      existing.populated("subCategory") ?? existing.subCategory;

    const categoryId =
      data.category !== undefined
        ? data.category
        : existingCategory
          ? String(existingCategory)
          : undefined;

    const subCategoryId =
      data.subCategory !== undefined
        ? data.subCategory
        : existingSubCategory
          ? String(existingSubCategory)
          : undefined;

    const relationshipChanged =
      data.category !== undefined || data.subCategory !== undefined;

    const willBeActive = data.isActive ?? existing.isActive;

    await this.validateCategoryAndSubCategory(
      workspace,

      categoryId,

      subCategoryId,

      relationshipChanged || willBeActive,
    );

    const name =
      data.name !== undefined ? this.validateName(data.name) : existing.name;

    if (data.name !== undefined || relationshipChanged) {
      await this.validateDuplicateName(
        workspace,

        name,

        categoryId,

        subCategoryId,

        id,
      );
    }

    if (data.barcode !== undefined) {
      await this.validateDuplicateBarcode(
        workspace,
        this.normalizeBarcode(data.barcode),

        id,
      );
    }

    if (data.purchasePrice !== undefined) {
      this.validateNumber(
        data.purchasePrice,

        "purchase price",
      );
    }

    if (data.sellingPrice !== undefined) {
      this.validateNumber(
        data.sellingPrice,

        "selling price",
      );
    }

    if (data.minimumStock !== undefined) {
      this.validateNumber(
        data.minimumStock,

        "minimum stock",
      );
    }

    if (data.tax !== undefined) {
      this.validateNumber(
        data.tax,

        "GST",

        100,
      );
    }

    const updateData: UpdateProductData = {
      updatedBy: new Types.ObjectId(workspace.userId),
    };

    if (data.name !== undefined) {
      updateData.name = name;
    }

    if (data.category !== undefined) {
      updateData.category = this.validateObjectId(
        data.category,

        "category ID",
      );
    }

    if (data.subCategory !== undefined) {
      updateData.subCategory = this.validateObjectId(
        data.subCategory,

        "subcategory ID",
      );
    }

    if (data.barcode !== undefined) {
      updateData.barcode = data.barcode.trim();
    }

    if (data.hsnCode !== undefined) {
      updateData.hsnCode = data.hsnCode.trim();
    }

    if (data.brand !== undefined) {
      updateData.brand = data.brand.trim();
    }

    if (data.unit !== undefined) {
      updateData.unit = this.validateUnit(data.unit);
    }

    if (data.purchasePrice !== undefined) {
      updateData.purchasePrice = data.purchasePrice;
    }

    if (data.sellingPrice !== undefined) {
      updateData.sellingPrice = data.sellingPrice;
    }

    if (data.minimumStock !== undefined) {
      updateData.minimumStock = data.minimumStock;
    }

    /*
     * Existing Product GST is preserved
     * unless explicitly changed.
     */

    if (data.tax !== undefined) {
      updateData.tax = data.tax;
    }

    if (data.description !== undefined) {
      updateData.description = data.description;
    }

    if (data.image !== undefined) {
      updateData.image = data.image;
    }

    if (data.isActive !== undefined) {
      updateData.isActive = data.isActive;
    }

    try {
      const updated = await ProductRepository.updateInBusiness(
        id,

        workspace.businessId,

        updateData,
      );

      if (!updated) {
        throw new ProductServiceError(404, "Product not found.");
      }

      return updated;
    } catch (error) {
      this.handleWriteError(error);
    }
  }

  /* ======================================================================== */
  /* SOFT DELETE PRODUCT                                                      */
  /* ======================================================================== */

  async delete(
    id: string,

    workspace: BusinessWorkspace,
  ) {
    const product = await this.getById(
      id,

      workspace,
    );

    if (product.stock !== 0) {
      throw new ProductServiceError(
        409,
        "Product cannot be deleted while stock remains. Deactivate it or adjust its inventory first.",
      );
    }

    const deleted = await ProductRepository.deleteInBusiness(
      id,

      workspace.businessId,

      workspace.userId,
    );

    if (!deleted) {
      throw new ProductServiceError(
        409,
        "Product could not be deleted. Its inventory or status may have changed.",
      );
    }

    return deleted;
  }

  /* ======================================================================== */
  /* EXPORT PRODUCTS                                                          */
  /* ======================================================================== */

  async exportProducts(
    query: ProductQuery,

    workspace: BusinessWorkspace,
  ) {
    await this.assertImportExportAccess(workspace);
    const settings = await this.getBusinessSettings(workspace);

    if (!settings.allowExport) {
      throw new ProductServiceError(
        403,
        "Product export is disabled for this business.",
      );
    }

    return ProductRepository.findAllForExportInBusiness(
      workspace.businessId,

      {
        ...query,

        sort: query.sort ?? "NAME_ASC",
      },
    );
  }

  /* ======================================================================== */
  /* BULK IMPORT                                                              */
  /* ======================================================================== */

  async bulkImport(
    rows: ProductExcelRow[],

    workspace: BusinessWorkspace,
  ) {
    await this.assertImportExportAccess(workspace);

    if (!Array.isArray(rows)) {
      throw new ProductServiceError(400, "Invalid Product import data.");
    }

    if (rows.length > 5000) {
      throw new ProductServiceError(
        400,
        "Maximum 5000 products allowed per import.",
      );
    }

    const settings = await this.getBusinessSettings(workspace);

    if (!settings.allowImport) {
      throw new ProductServiceError(
        403,
        "Product import is disabled for this business.",
      );
    }

    const businessObjectId = new Types.ObjectId(workspace.businessId);

    /* ---------------------------------------------------------------------- */
    /* LOAD BUSINESS MASTER DATA                                              */
    /* ---------------------------------------------------------------------- */

    const [categories, subCategories] = await Promise.all([
      Category.find({
        businessId: businessObjectId,

        isActive: true,
      })
        .select("_id name")
        .lean()
        .exec(),

      SubCategory.find({
        businessId: businessObjectId,

        isActive: true,
      })
        .select("_id name category")
        .lean()
        .exec(),
    ]);

    /* ---------------------------------------------------------------------- */
    /* CATEGORY LOOKUP                                                        */
    /* ---------------------------------------------------------------------- */

    const categoryMap = new Map<string, Types.ObjectId[]>();

    for (const category of categories) {
      const key = this.normalizeName(category.name);

      const ids = categoryMap.get(key) ?? [];

      ids.push(category._id);

      categoryMap.set(key, ids);
    }

    /* ---------------------------------------------------------------------- */
    /* SUBCATEGORY LOOKUP                                                     */
    /* ---------------------------------------------------------------------- */

    const subCategoryMap = new Map<string, Types.ObjectId[]>();

    for (const subCategory of subCategories) {
      const key = JSON.stringify([
        String(subCategory.category),

        this.normalizeName(subCategory.name),
      ]);

      const ids = subCategoryMap.get(key) ?? [];

      ids.push(subCategory._id);

      subCategoryMap.set(key, ids);
    }

    /* ---------------------------------------------------------------------- */
    /* BUSINESS-SCOPED DUPLICATE LOOKUP                                      */
    /* ---------------------------------------------------------------------- */

    const requestedCodes = [
      ...new Set(
        rows
          .map((row) =>
            typeof row.productCode === "string"
              ? row.productCode.trim().toUpperCase()
              : "",
          )
          .filter(Boolean),
      ),
    ];

    const requestedBarcodes = [
      ...new Set(
        rows
          .map((row) =>
            typeof row.barcode === "string" ? row.barcode.trim() : "",
          )
          .filter(Boolean),
      ),
    ];

    const [existingCodeProducts, existingBarcodeProducts] = await Promise.all([
      ProductRepository.findByCodesInBusiness(
        requestedCodes,
        workspace.businessId,
      ),

      ProductRepository.findByBarcodesInBusiness(
        requestedBarcodes,
        workspace.businessId,
      ),
    ]);

    const existingCodes = new Set(
      existingCodeProducts.map((product) =>
        product.productCode.trim().toUpperCase(),
      ),
    );

    const existingBarcodes = new Set(
      existingBarcodeProducts
        .map((product) => product.barcode)
        .filter(
          (barcode): barcode is string =>
            typeof barcode === "string" && Boolean(barcode),
        ),
    );

    /* ---------------------------------------------------------------------- */
    /* IMPORT CONTAINERS                                                      */
    /* ---------------------------------------------------------------------- */

    const products: CreateProductData[] = [];

    const errors: ProductImportError[] = [];

    const importedNames = new Set<string>();

    /* ---------------------------------------------------------------------- */
    /* PROCESS EXCEL ROWS                                                     */
    /* ---------------------------------------------------------------------- */

    for (let index = 0; index < rows.length; index++) {
      const row = rows[index];

      const rowNumber = index + 2;

      let field = "Product";

      try {
        /* PRODUCT CODE */

        field = "Product Code";

        const productCode =
          typeof row.productCode === "string"
            ? row.productCode.trim().toUpperCase()
            : "";

        if (!productCode || productCode.length > 30) {
          throw new ProductServiceError(400, "Invalid Product code.");
        }

        if (existingCodes.has(productCode)) {
          throw new ProductServiceError(409, "Product code already exists.");
        }

        /* PRODUCT NAME */

        field = "Product Name";

        const name = this.validateName(row.name);

        /* BARCODE */

        field = "Barcode";

        const barcode = this.normalizeBarcode(row.barcode);

        if (barcode && existingBarcodes.has(barcode)) {
          throw new ProductServiceError(409, "Barcode already exists.");
        }

        /* CATEGORY */

        field = "Category";

        let categoryId: Types.ObjectId | undefined;

        if (row.category?.trim()) {
          const ids = categoryMap.get(this.normalizeName(row.category));

          if (!ids || ids.length === 0) {
            throw new ProductServiceError(
              400,
              "Category not found or inactive.",
            );
          }

          if (ids.length > 1) {
            throw new ProductServiceError(409, "Category name is ambiguous.");
          }

          categoryId = ids[0];
        }

        /* SUBCATEGORY */

        field = "Sub Category";

        let subCategoryId: Types.ObjectId | undefined;

        if (row.subCategory?.trim()) {
          if (!categoryId) {
            throw new ProductServiceError(
              400,
              "Category is required for the selected Subcategory.",
            );
          }

          const key = JSON.stringify([
            categoryId.toString(),

            this.normalizeName(row.subCategory),
          ]);

          const ids = subCategoryMap.get(key);

          if (!ids || ids.length === 0) {
            throw new ProductServiceError(
              400,
              "Subcategory not found in the selected Category.",
            );
          }

          if (ids.length > 1) {
            throw new ProductServiceError(
              409,
              "Subcategory name is ambiguous.",
            );
          }

          subCategoryId = ids[0];
        }

        /* DUPLICATE NAME */

        field = "Product Name";

        const nameKey = JSON.stringify([
          categoryId?.toString() ?? null,

          subCategoryId?.toString() ?? null,

          this.normalizeName(name),
        ]);

        if (importedNames.has(nameKey)) {
          throw new ProductServiceError(
            409,
            "Duplicate Product name in Excel.",
          );
        }

        await this.validateDuplicateName(
          workspace,

          name,

          categoryId?.toString(),

          subCategoryId?.toString(),
        );

        /* UNIT */

        field = "Unit";

        const unit = this.validateUnit(row.unit);

        /* PRICE */

        field = "Purchase Price";

        this.validateNumber(
          row.purchasePrice,

          "purchase price",
        );

        field = "Selling Price";

        this.validateNumber(
          row.sellingPrice,

          "selling price",
        );

        /* INVENTORY */

        field = "Stock";

        this.validateNumber(
          row.stock,

          "stock",
        );

        field = "Minimum Stock";

        this.validateNumber(
          row.minimumStock,

          "minimum stock",
        );

        /* GST */

        field = "GST";

        const tax = row.tax ?? settings.defaultGST;

        this.validateNumber(
          tax,

          "GST",

          100,
        );

        /* STATUS */

        field = "Status";

        if (row.isActive !== undefined && typeof row.isActive !== "boolean") {
          throw new ProductServiceError(400, "Invalid Product status.");
        }

        /* ACCEPT VALID ROW */

        products.push({
          productCode,

          name,

          category: categoryId,

          subCategory: subCategoryId,

          barcode,

          hsnCode: row.hsnCode ?? "",

          brand: row.brand ?? "",

          unit,

          purchasePrice: row.purchasePrice,

          sellingPrice: row.sellingPrice,

          stock: row.stock,

          minimumStock: row.minimumStock,

          tax,

          description: row.description ?? "",

          image: row.image ?? "",

          isActive: row.isActive ?? true,

          createdBy: new Types.ObjectId(workspace.userId),
        });

        existingCodes.add(productCode);

        importedNames.add(nameKey);

        if (barcode) {
          existingBarcodes.add(barcode);
        }
      } catch (error) {
        if (!(error instanceof ProductServiceError)) {
          throw error;
        }

        errors.push({
          row: rowNumber,

          field,

          message: error.message,
        });
      }
    }

    /* ---------------------------------------------------------------------- */
    /* TRANSACTIONAL INSERT                                                   */
    /* ---------------------------------------------------------------------- */

    let importedCount = 0;

    if (products.length > 0) {
      try {
        const inserted = await ProductRepository.bulkCreateInBusiness(
          workspace.businessId,

          products,
        );

        if (!inserted) {
          throw new ProductServiceError(
            500,
            "Product import result could not be verified.",
          );
        }

        importedCount = inserted.length;
      } catch (error) {
        this.handleWriteError(error);
      }
    }

    /* ---------------------------------------------------------------------- */
    /* IMPORT RESPONSE                                                        */
    /* ---------------------------------------------------------------------- */

    return {
      success: true,

      summary: {
        total: rows.length,

        imported: importedCount,

        skipped: errors.length,
      },

      errors,
    };
  }
}

/* ========================================================================== */
/* EXPORT                                                                     */
/* ========================================================================== */

export default new ProductService();
