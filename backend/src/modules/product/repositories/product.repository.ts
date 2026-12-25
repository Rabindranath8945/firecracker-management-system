import { Types } from "mongoose";

import type { ClientSession } from "mongoose";

import Product from "../models/product.model.js";

import type { IProduct } from "../interfaces/product.interface.js";

/* ========================================================================== */
/* TYPES                                                                      */
/* ========================================================================== */

export interface ProductQueryOptions {
  page?: number;

  limit?: number;

  search?: string;

  sort?:
    | "NAME_ASC"
    | "NAME_DESC"
    | "PRICE_ASC"
    | "PRICE_DESC"
    | "STOCK_ASC"
    | "STOCK_DESC";

  category?: string;

  subCategory?: string;

  isActive?: boolean;

  stock?: "IN_STOCK" | "LOW_STOCK" | "OUT_OF_STOCK";

  minPrice?: number;

  maxPrice?: number;
}

export interface BusinessProductQueryOptions extends ProductQueryOptions {
  includeInactive?: boolean;
}

export type CreateProductData = Pick<
  IProduct,
  | "productCode"
  | "name"
  | "unit"
  | "purchasePrice"
  | "sellingPrice"
  | "createdBy"
> &
  Partial<
    Pick<
      IProduct,
      | "category"
      | "subCategory"
      | "barcode"
      | "hsnCode"
      | "brand"
      | "stock"
      | "minimumStock"
      | "tax"
      | "description"
      | "image"
      | "isActive"
    >
  >;

export type UpdateProductData = Partial<
  Pick<
    IProduct,
    | "name"
    | "category"
    | "subCategory"
    | "barcode"
    | "hsnCode"
    | "brand"
    | "unit"
    | "purchasePrice"
    | "sellingPrice"
    | "minimumStock"
    | "tax"
    | "description"
    | "image"
    | "isActive"
    | "updatedBy"
  >
>;

/* ========================================================================== */
/* PRODUCT REPOSITORY                                                         */
/* ========================================================================== */

class ProductRepository {
  /* ======================================================================== */
  /* PRIVATE HELPERS                                                          */
  /* ======================================================================== */

  private toObjectId(value: string, field = "ID"): Types.ObjectId {
    if (!/^[a-fA-F0-9]{24}$/.test(value)) {
      throw new Error(`Invalid ${field}.`);
    }

    return new Types.ObjectId(value);
  }

  private escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  private validateQuantity(quantity: number): void {
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new Error("Stock quantity must be a positive finite number.");
    }
  }

  private getPagination(options: ProductQueryOptions, legacy = false) {
    const requestedPage = options.page ?? 1;

    const requestedLimit = options.limit ?? 20;

    const page = Number.isSafeInteger(requestedPage)
      ? Math.min(1_000_000, Math.max(1, requestedPage))
      : 1;

    const limit = Number.isSafeInteger(requestedLimit)
      ? Math.min(
          legacy ? Number.MAX_SAFE_INTEGER : 100,
          Math.max(1, requestedLimit),
        )
      : 20;

    const skip = (page - 1) * limit;

    if (!Number.isSafeInteger(skip)) {
      throw new Error("Invalid pagination offset.");
    }

    return {
      page,
      limit,
      skip,
    };
  }

  /* ------------------------------------------------------------------------ */
  /* SORTING                                                                  */
  /* ------------------------------------------------------------------------ */

  private getSort(sort?: ProductQueryOptions["sort"]): Record<string, 1 | -1> {
    switch (sort) {
      case "NAME_DESC":
        return {
          name: -1,
          _id: 1,
        };

      case "PRICE_ASC":
        return {
          sellingPrice: 1,
          _id: 1,
        };

      case "PRICE_DESC":
        return {
          sellingPrice: -1,
          _id: 1,
        };

      case "STOCK_ASC":
        return {
          stock: 1,
          _id: 1,
        };

      case "STOCK_DESC":
        return {
          stock: -1,
          _id: 1,
        };

      case "NAME_ASC":
      default:
        return {
          name: 1,
          _id: 1,
        };
    }
  }

  /* ------------------------------------------------------------------------ */
  /* BUILD PRODUCT FILTER                                                     */
  /* ------------------------------------------------------------------------ */

  private buildFilter(
    options: BusinessProductQueryOptions,
    businessId?: Types.ObjectId,
  ): Record<string, unknown> {
    const query: Record<string, unknown> = {
      isDeleted: false,
    };

    /* BUSINESS */

    if (businessId) {
      query.businessId = businessId;
    }

    /* ACTIVE STATUS */

    if (typeof options.isActive === "boolean") {
      query.isActive = options.isActive;
    } else if (!options.includeInactive) {
      query.isActive = true;
    }

    /* SEARCH */

    const search = options.search?.trim().slice(0, 100);

    if (search) {
      const regex = new RegExp(this.escapeRegex(search), "i");

      query.$or = [
        { name: regex },
        { productCode: regex },
        { barcode: regex },
        { brand: regex },
        { hsnCode: regex },
      ];
    }

    /* CATEGORY */

    if (options.category) {
      query.category = this.toObjectId(options.category, "category ID");
    }

    /* SUBCATEGORY */

    if (options.subCategory) {
      query.subCategory = this.toObjectId(
        options.subCategory,
        "subcategory ID",
      );
    }

    /* PRICE */

    const { minPrice, maxPrice } = options;

    if (
      minPrice !== undefined &&
      (!Number.isFinite(minPrice) || minPrice < 0)
    ) {
      throw new Error("Invalid minimum price.");
    }

    if (
      maxPrice !== undefined &&
      (!Number.isFinite(maxPrice) || maxPrice < 0)
    ) {
      throw new Error("Invalid maximum price.");
    }

    if (
      minPrice !== undefined &&
      maxPrice !== undefined &&
      minPrice > maxPrice
    ) {
      throw new Error("Minimum price cannot exceed maximum price.");
    }

    if (minPrice !== undefined || maxPrice !== undefined) {
      const priceFilter: Record<string, number> = {};

      if (minPrice !== undefined) {
        priceFilter.$gte = minPrice;
      }

      if (maxPrice !== undefined) {
        priceFilter.$lte = maxPrice;
      }

      query.sellingPrice = priceFilter;
    }

    /* STOCK */

    switch (options.stock) {
      case "IN_STOCK":
        query.$expr = {
          $gt: ["$stock", "$minimumStock"],
        };

        break;

      case "LOW_STOCK":
        query.$expr = {
          $and: [
            {
              $gt: ["$stock", 0],
            },
            {
              $lte: ["$stock", "$minimumStock"],
            },
          ],
        };

        break;

      case "OUT_OF_STOCK":
        query.stock = 0;

        break;
    }

    return query;
  }

  /* ------------------------------------------------------------------------ */
  /* BUILD PRODUCT DOCUMENT                                                   */
  /* ------------------------------------------------------------------------ */

  private buildProductDocument(
    businessId: Types.ObjectId,
    data: CreateProductData,
  ) {
    return {
      businessId,

      productCode: data.productCode,

      name: data.name,

      category: data.category,

      subCategory: data.subCategory,

      barcode: data.barcode?.trim() || undefined,

      hsnCode: data.hsnCode ?? "",

      brand: data.brand ?? "",

      unit: data.unit,

      purchasePrice: data.purchasePrice,

      sellingPrice: data.sellingPrice,

      stock: data.stock ?? 0,

      minimumStock: data.minimumStock ?? 0,

      tax: data.tax ?? 0,

      description: data.description ?? "",

      image: data.image ?? "",

      isActive: data.isActive ?? true,

      isDeleted: false,

      deletedAt: null,

      deletedBy: null,

      createdBy: data.createdBy,

      updatedBy: null,
    };
  }

  /* ------------------------------------------------------------------------ */
  /* EXECUTE PRODUCT LIST                                                     */
  /* ------------------------------------------------------------------------ */

  private async executeFindAll(
    options: BusinessProductQueryOptions,
    businessId?: Types.ObjectId,
  ) {
    const { page, limit, skip } = this.getPagination(options, !businessId);

    const filter = this.buildFilter(options, businessId);

    const sort = this.getSort(options.sort);

    const categoryPopulation = {
      path: "category",

      select: "categoryCode name",

      ...(businessId
        ? {
            match: {
              businessId,
            },
          }
        : {}),
    };

    const subCategoryPopulation = {
      path: "subCategory",

      select: "subCategoryCode name",

      ...(businessId
        ? {
            match: {
              businessId,
            },
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      Product.find(filter)
        .populate(categoryPopulation)
        .populate(subCategoryPopulation)
        .sort(sort)
        .skip(skip)
        .limit(limit)
        .exec(),

      Product.countDocuments(filter).exec(),
    ]);

    const totalPages = Math.ceil(total / limit);

    return {
      items,

      pagination: {
        page,

        limit,

        total,

        totalPages,

        hasNextPage: page < totalPages,

        hasPreviousPage: page > 1,
      },
    };
  }

  /* ======================================================================== */
  /* BUSINESS-SCOPED CREATE                                                   */
  /* ======================================================================== */

  async createInBusiness(businessId: string, data: CreateProductData) {
    const businessObjectId = this.toObjectId(businessId, "business ID");

    return Product.create(this.buildProductDocument(businessObjectId, data));
  }

  /* ======================================================================== */
  /* BUSINESS-SCOPED PRODUCT LIST                                             */
  /* ======================================================================== */

  async findAllInBusiness(
    businessId: string,
    options: BusinessProductQueryOptions = {},
  ) {
    return this.executeFindAll(
      options,

      this.toObjectId(businessId, "business ID"),
    );
  }

  /* ======================================================================== */
  /* BUSINESS-SCOPED PRODUCT LOOKUPS                                          */
  /* ======================================================================== */

  async findByIdInBusiness(
    id: string,
    businessId: string,
    session?: ClientSession,
  ) {
    const businessObjectId = this.toObjectId(businessId, "business ID");

    return Product.findOne({
      _id: this.toObjectId(id, "product ID"),

      businessId: businessObjectId,

      isDeleted: false,
    })
      .populate({
        path: "category",

        select: "categoryCode name",

        match: {
          businessId: businessObjectId,
        },
      })
      .populate({
        path: "subCategory",

        select: "subCategoryCode name",

        match: {
          businessId: businessObjectId,
        },
      })
      .session(session ?? null)
      .exec();
  }

  /* ------------------------------------------------------------------------ */
  /* FIND BY CODE                                                             */
  /* ------------------------------------------------------------------------ */

  async findByCodeInBusiness(productCode: string, businessId: string) {
    return Product.findOne({
      businessId: this.toObjectId(businessId, "business ID"),

      productCode: productCode.trim().toUpperCase(),
    }).exec();
  }

  /* ------------------------------------------------------------------------ */
  /* FIND BY BARCODE                                                          */
  /* ------------------------------------------------------------------------ */

  async findByBarcodeInBusiness(barcode: string, businessId: string) {
    const normalizedBarcode = barcode.trim();

    if (!normalizedBarcode) {
      return null;
    }

    return Product.findOne({
      businessId: this.toObjectId(businessId, "business ID"),

      barcode: normalizedBarcode,
    }).exec();
  }

  /* ------------------------------------------------------------------------ */
  /* FIND BY NAME                                                             */
  /* ------------------------------------------------------------------------ */

  async findByNameInBusiness(
    name: string,
    businessId: string,
    categoryId?: string,
    subCategoryId?: string,
  ) {
    return Product.findOne({
      businessId: this.toObjectId(businessId, "business ID"),

      name: new RegExp(`^${this.escapeRegex(name.trim())}$`, "i"),

      category: categoryId ? this.toObjectId(categoryId, "category ID") : null,

      subCategory: subCategoryId
        ? this.toObjectId(subCategoryId, "subcategory ID")
        : null,
    }).exec();
  }

  /* ------------------------------------------------------------------------ */
  /* FIND PRODUCT CODES                                                       */
  /* ------------------------------------------------------------------------ */

  async findCodesInBusiness(businessId: string) {
    return Product.find({
      businessId: this.toObjectId(businessId, "business ID"),
    })
      .select("productCode")
      .lean()
      .exec();
  }

  async findByCodesInBusiness(productCodes: string[], businessId: string) {
    const codes = [
      ...new Set(
        productCodes.map((code) => code.trim().toUpperCase()).filter(Boolean),
      ),
    ];

    return Product.find({
      businessId: this.toObjectId(businessId, "business ID"),

      productCode: {
        $in: codes,
      },
    })
      .select("productCode")
      .lean()
      .exec();
  }

  /* ------------------------------------------------------------------------ */
  /* FIND BARCODES                                                            */
  /* ------------------------------------------------------------------------ */

  async findByBarcodesInBusiness(barcodes: string[], businessId: string) {
    const normalizedBarcodes = [
      ...new Set(barcodes.map((barcode) => barcode.trim()).filter(Boolean)),
    ];

    return Product.find({
      businessId: this.toObjectId(businessId, "business ID"),

      barcode: {
        $in: normalizedBarcodes,
      },
    })
      .select("barcode")
      .lean()
      .exec();
  }

  /* ------------------------------------------------------------------------ */
  /* ACTIVE PRODUCT BARCODE LOOKUP — POS                                      */
  /* ------------------------------------------------------------------------ */

  async findActiveByBarcodeInBusiness(barcode: string, businessId: string) {
    const normalizedBarcode = barcode.trim();

    if (!normalizedBarcode) {
      return null;
    }

    return Product.findOne({
      businessId: this.toObjectId(businessId, "business ID"),

      barcode: normalizedBarcode,

      isActive: true,

      isDeleted: false,
    }).exec();
  }

  /* ======================================================================== */
  /* BUSINESS-SCOPED UPDATE                                                   */
  /* ======================================================================== */

  async updateInBusiness(
    id: string,
    businessId: string,
    data: UpdateProductData,
  ) {
    const allowedFields: Array<keyof UpdateProductData> = [
      "name",
      "category",
      "subCategory",
      "barcode",
      "hsnCode",
      "brand",
      "unit",
      "purchasePrice",
      "sellingPrice",
      "minimumStock",
      "tax",
      "description",
      "image",
      "isActive",
      "updatedBy",
    ];

    const set: Record<string, unknown> = {};

    const unset: Record<string, 1> = {};

    for (const field of allowedFields) {
      const value = data[field];

      if (value === undefined) {
        continue;
      }

      if (field === "barcode") {
        if (typeof value !== "string" || !value.trim()) {
          unset.barcode = 1;

          continue;
        }

        set.barcode = value.trim();

        continue;
      }

      set[field] = value;
    }

    if (Object.keys(set).length === 0 && Object.keys(unset).length === 0) {
      throw new Error("No valid Product fields supplied for update.");
    }

    const update: Record<string, unknown> = {};

    if (Object.keys(set).length > 0) {
      update.$set = set;
    }

    if (Object.keys(unset).length > 0) {
      update.$unset = unset;
    }

    return Product.findOneAndUpdate(
      {
        _id: this.toObjectId(id, "product ID"),

        businessId: this.toObjectId(businessId, "business ID"),

        isDeleted: false,
      },

      update,

      {
        returnDocument: "after",

        runValidators: true,
      },
    ).exec();
  }

  /* ======================================================================== */
  /* BUSINESS-SCOPED INVENTORY                                                */
  /* ======================================================================== */

  async increaseStockInBusiness(
    productId: string,
    businessId: string,
    quantity: number,
    session?: ClientSession,
  ) {
    this.validateQuantity(quantity);

    return Product.findOneAndUpdate(
      {
        _id: this.toObjectId(productId, "product ID"),

        businessId: this.toObjectId(businessId, "business ID"),

        isDeleted: false,

        isActive: true,

        stock: {
          $gte: 0,

          $lte: Number.MAX_VALUE - quantity,
        },
      },

      {
        $inc: {
          stock: quantity,
        },
      },

      {
        returnDocument: "after",

        session,
      },
    ).exec();
  }

  async decreaseStockInBusiness(
    productId: string,
    businessId: string,
    quantity: number,
    session?: ClientSession,
  ) {
    this.validateQuantity(quantity);

    return Product.findOneAndUpdate(
      {
        _id: this.toObjectId(productId, "product ID"),

        businessId: this.toObjectId(businessId, "business ID"),

        isDeleted: false,

        isActive: true,

        stock: {
          $gte: quantity,

          $lte: Number.MAX_VALUE,
        },
      },

      {
        $inc: {
          stock: -quantity,
        },
      },

      {
        returnDocument: "after",

        session,
      },
    ).exec();
  }

  /* ======================================================================== */
  /* BUSINESS-SCOPED SOFT DELETE                                              */
  /* ======================================================================== */

  async deleteInBusiness(id: string, businessId: string, userId: string) {
    const userObjectId = this.toObjectId(userId, "user ID");

    return Product.findOneAndUpdate(
      {
        _id: this.toObjectId(id, "product ID"),

        businessId: this.toObjectId(businessId, "business ID"),

        isDeleted: false,

        stock: 0,
      },

      {
        $set: {
          isActive: false,

          isDeleted: true,

          deletedAt: new Date(),

          deletedBy: userObjectId,

          updatedBy: userObjectId,
        },
      },

      {
        returnDocument: "after",

        runValidators: true,
      },
    ).exec();
  }

  /* ======================================================================== */
  /* BUSINESS-SCOPED BULK CREATE                                              */
  /* ======================================================================== */

  async bulkCreateInBusiness(
    businessId: string,
    products: CreateProductData[],
  ) {
    if (products.length === 0) {
      return [];
    }

    if (products.length > 5000) {
      throw new Error("Maximum 5000 products allowed per import.");
    }

    const businessObjectId = this.toObjectId(businessId, "business ID");

    const documents = products.map((data) =>
      this.buildProductDocument(businessObjectId, data),
    );

    const session = await Product.startSession();

    try {
      return await session.withTransaction(
        async () => {
          return Product.insertMany(documents, {
            ordered: true,

            session,
          });
        },

        {
          readConcern: {
            level: "snapshot",
          },

          writeConcern: {
            w: "majority",
          },
        },
      );
    } finally {
      await session.endSession();
    }
  }

  /* ======================================================================== */
  /* BUSINESS-SCOPED COUNT                                                    */
  /* ======================================================================== */

  async countInBusiness(businessId: string, isActive?: boolean) {
    const filter: Record<string, unknown> = {
      businessId: this.toObjectId(businessId, "business ID"),

      isDeleted: false,
    };

    if (typeof isActive === "boolean") {
      filter.isActive = isActive;
    }

    return Product.countDocuments(filter).exec();
  }

  /* ======================================================================== */
  /* BUSINESS-SCOPED EXPORT                                                   */
  /* ======================================================================== */

  async findAllForExportInBusiness(
    businessId: string,
    options: BusinessProductQueryOptions = {},
  ) {
    const businessObjectId = this.toObjectId(businessId, "business ID");

    const filter = this.buildFilter(options, businessObjectId);

    return Product.find(filter)
      .populate({
        path: "category",

        select: "categoryCode name",

        match: {
          businessId: businessObjectId,
        },
      })
      .populate({
        path: "subCategory",

        select: "subCategoryCode name",

        match: {
          businessId: businessObjectId,
        },
      })
      .sort(this.getSort(options.sort))
      .exec();
  }

  /* ======================================================================== */
  /* LEGACY METHODS                                                           */
  /*                                                                          */
  /* TEMPORARY COMPATIBILITY ONLY                                             */
  /* REMOVE AFTER ALL DEPENDENT MODULES ARE MIGRATED                           */
  /* ======================================================================== */

  /**
   * @deprecated Use createInBusiness().
   */
  async create(data: Partial<IProduct>) {
    return Product.create(data);
  }

  /**
   * @deprecated Use findCodesInBusiness() after
   * business-specific numbering migration.
   */
  async findCodes() {
    return Product.find({}).select("productCode").exec();
  }

  /**
   * @deprecated Use findByNameInBusiness().
   */
  async findByName(name: string) {
    return Product.findOne({
      name: new RegExp(`^${this.escapeRegex(name.trim())}$`, "i"),
    }).exec();
  }

  /**
   * @deprecated Use findByIdInBusiness().
   */
  async findById(id: string) {
    return Product.findOne({
      _id: this.toObjectId(id, "product ID"),

      isDeleted: false,
    })
      .populate("category", "categoryCode name")
      .populate("subCategory", "subCategoryCode name")
      .exec();
  }

  /**
   * @deprecated Use findByBarcodeInBusiness().
   */
  async findByBarcode(barcode: string) {
    return Product.findOne({
      barcode: barcode.trim(),
    }).exec();
  }

  /**
   * @deprecated Use findByCodesInBusiness().
   */
  async findByCodes(productCodes: string[]) {
    return Product.find({
      productCode: {
        $in: productCodes,
      },
    })
      .select("productCode")
      .exec();
  }

  /**
   * @deprecated Use findByCodeInBusiness().
   */
  async findByCode(productCode: string) {
    return Product.findOne({
      productCode: productCode.trim().toUpperCase(),
    }).exec();
  }

  /**
   * @deprecated Use findByBarcodesInBusiness().
   */
  async findByBarcodes(barcodes: string[]) {
    return Product.find({
      barcode: {
        $in: barcodes,
      },
    })
      .select("barcode")
      .exec();
  }

  /**
   * @deprecated Use findAllInBusiness().
   */
  async findAll(options: ProductQueryOptions = {}) {
    return this.executeFindAll(options);
  }

  /**
   * @deprecated Use updateInBusiness().
   */
  async update(id: string, data: Partial<IProduct>) {
    return Product.findOneAndUpdate(
      {
        _id: this.toObjectId(id, "product ID"),

        isDeleted: false,
      },

      data,

      {
        returnDocument: "after",

        runValidators: true,
      },
    ).exec();
  }

  /**
   * @deprecated Use bulkCreateInBusiness().
   */
  async bulkCreate(products: Partial<IProduct>[]) {
    return Product.insertMany(products, {
      ordered: false,
    });
  }

  /* ======================================================================== */
  /* LEGACY INVENTORY METHODS                                                 */
  /* ======================================================================== */

  /**
   * @deprecated Use increaseStockInBusiness().
   */
  async increaseStock(
    productId: string,
    quantity: number,
    session?: ClientSession,
  ) {
    this.validateQuantity(quantity);

    return Product.findOneAndUpdate(
      {
        _id: this.toObjectId(productId, "product ID"),

        isDeleted: false,

        stock: {
          $gte: 0,

          $lte: Number.MAX_VALUE - quantity,
        },
      },

      {
        $inc: {
          stock: quantity,
        },
      },

      {
        returnDocument: "after",

        session,
      },
    ).exec();
  }

  /**
   * @deprecated Use decreaseStockInBusiness().
   */
  async decreaseStock(
    productId: string,
    quantity: number,
    session?: ClientSession,
  ) {
    this.validateQuantity(quantity);

    return Product.findOneAndUpdate(
      {
        _id: this.toObjectId(productId, "product ID"),

        isDeleted: false,

        stock: {
          $gte: quantity,

          $lte: Number.MAX_VALUE,
        },
      },

      {
        $inc: {
          stock: -quantity,
        },
      },

      {
        returnDocument: "after",

        session,
      },
    ).exec();
  }

  /* ======================================================================== */
  /* LEGACY DELETE                                                            */
  /* ======================================================================== */

  /**
   * @deprecated Use deleteInBusiness().
   *
   * Temporarily disabled until ProductService
   * supplies verified business and user IDs.
   */
  async delete(id: string): Promise<IProduct | null> {
    this.toObjectId(id, "product ID");

    throw new Error(
      "Legacy Product deletion is disabled. Use deleteInBusiness().",
    );
  }

  /* ======================================================================== */
  /* BACKUP AND RESTORE COMPATIBILITY                                         */
  /* ======================================================================== */

  /**
   * @deprecated Requires Backup and Restore audit.
   *
   * Disabled to prevent accidental data loss.
   */
  async bulkReplace(
    businessId: string,
    data: Partial<IProduct>[],
  ): Promise<IProduct[]> {
    this.toObjectId(businessId, "business ID");

    void data;

    throw new Error(
      "Product bulk replacement is disabled pending Backup and Restore audit.",
    );
  }

  /**
   * @deprecated Requires Backup and Restore audit.
   *
   * Disabled to prevent permanent inventory loss.
   */
  async clearBusinessData(businessId: string): Promise<{
    acknowledged: boolean;
    deletedCount: number;
  }> {
    this.toObjectId(businessId, "business ID");

    throw new Error(
      "Product data clearing is disabled pending Backup and Restore audit.",
    );
  }
}

/* ========================================================================== */
/* EXPORT                                                                     */
/* ========================================================================== */

export default new ProductRepository();
