import { Types } from "mongoose";

import SubCategory from "../models/sub-category.model.js";

import type { ISubCategory } from "../interfaces/sub-category.interface.js";

/* ========================================================================== */
/* TYPES                                                                      */
/* ========================================================================== */

interface FindAllOptions {
  page: number;
  limit: number;
  search?: string;
  sort?: string;
  order?: "asc" | "desc";
  category?: string;
  isActive?: boolean;
}

type CreateSubCategoryData = Pick<
  ISubCategory,
  "businessId" | "subCategoryCode" | "name" | "category" | "createdBy"
> &
  Partial<
    Pick<ISubCategory, "description" | "image" | "isActive" | "updatedBy">
  >;

type UpdateSubCategoryData = Partial<
  Pick<
    ISubCategory,
    "name" | "category" | "description" | "image" | "isActive" | "updatedBy"
  >
>;

/* ========================================================================== */
/* CONSTANTS                                                                  */
/* ========================================================================== */

const ALLOWED_SORT_FIELDS = new Set<string>([
  "name",
  "subCategoryCode",
  "createdAt",
  "updatedAt",
  "isActive",
]);

/* ========================================================================== */
/* REPOSITORY                                                                 */
/* ========================================================================== */

class SubCategoryRepository {
  /* ------------------------------------------------------------------------ */
  /* OBJECT ID VALIDATION                                                     */
  /* ------------------------------------------------------------------------ */

  private toObjectId(value: string, fieldName: string): Types.ObjectId {
    if (!Types.ObjectId.isValid(value)) {
      throw new Error(`Invalid ${fieldName}.`);
    }

    return new Types.ObjectId(value);
  }

  /* ------------------------------------------------------------------------ */
  /* ESCAPE SEARCH REGEX                                                      */
  /* ------------------------------------------------------------------------ */

  private escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  /* ------------------------------------------------------------------------ */
  /* PAGINATION                                                               */
  /* ------------------------------------------------------------------------ */

  private getPagination(page: number, limit: number) {
    const safePage =
      Number.isSafeInteger(page) && page > 0 ? Math.min(page, 1_000_000) : 1;

    const safeLimit =
      Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, 100) : 20;

    return {
      safePage,
      safeLimit,
      skip: (safePage - 1) * safeLimit,
    };
  }

  /* ------------------------------------------------------------------------ */
  /* BUILD FILTER                                                             */
  /* ------------------------------------------------------------------------ */

  private buildFilter(
    options: FindAllOptions,
    businessId?: string,
  ): Record<string, unknown> {
    const { search, category, isActive } = options;

    const filter: Record<string, unknown> = {};

    /* BUSINESS */

    if (businessId !== undefined) {
      filter.businessId = this.toObjectId(businessId, "business ID");
    }

    /* SEARCH */

    if (search?.trim()) {
      const keyword = this.escapeRegex(search.trim().slice(0, 100));

      filter.$or = [
        {
          name: {
            $regex: keyword,
            $options: "i",
          },
        },
        {
          subCategoryCode: {
            $regex: keyword,
            $options: "i",
          },
        },
      ];
    }

    /* CATEGORY */

    if (category) {
      filter.category = this.toObjectId(category, "category ID");
    }

    /* STATUS */

    if (typeof isActive === "boolean") {
      filter.isActive = isActive;
    }

    return filter;
  }

  /* ------------------------------------------------------------------------ */
  /* INTERNAL LIST QUERY                                                      */
  /* ------------------------------------------------------------------------ */

  private async executeFindAll(options: FindAllOptions, businessId?: string) {
    const filter = this.buildFilter(options, businessId);

    const { safePage, safeLimit, skip } = this.getPagination(
      options.page,
      options.limit,
    );

    /* SORT */

    const sortField =
      options.sort && ALLOWED_SORT_FIELDS.has(options.sort)
        ? options.sort
        : "name";

    const sortOrder: 1 | -1 = options.order === "desc" ? -1 : 1;

    /* CATEGORY POPULATION */

    const categoryPopulation = {
      path: "category",

      select: "name categoryCode",

      ...(businessId !== undefined
        ? {
            match: {
              businessId: this.toObjectId(businessId, "business ID"),
            },
          }
        : {}),
    };

    /* QUERY */

    const [items, total] = await Promise.all([
      SubCategory.find(filter)
        .populate(categoryPopulation)
        .populate("productCount")
        .sort({
          [sortField]: sortOrder,
          _id: 1,
        })
        .skip(skip)
        .limit(safeLimit)
        .lean({
          virtuals: true,
        }),

      SubCategory.countDocuments(filter),
    ]);

    return {
      items,
      total,
      page: safePage,
      limit: safeLimit,
      totalPages: total === 0 ? 0 : Math.ceil(total / safeLimit),
    };
  }

  /* ======================================================================== */
  /* BUSINESS SPECIFIC METHODS                                                */
  /* ======================================================================== */

  /* ------------------------------------------------------------------------ */
  /* GET ALL IN BUSINESS                                                      */
  /* ------------------------------------------------------------------------ */

  async findAllInBusiness(businessId: string, options: FindAllOptions) {
    return this.executeFindAll(options, businessId);
  }

  /* ------------------------------------------------------------------------ */
  /* GET BY ID IN BUSINESS                                                    */
  /* ------------------------------------------------------------------------ */

  async findByIdInBusiness(id: string, businessId: string) {
    const subCategoryId = this.toObjectId(id, "sub category ID");

    const ownerBusinessId = this.toObjectId(businessId, "business ID");

    return SubCategory.findOne({
      _id: subCategoryId,

      businessId: ownerBusinessId,
    })
      .populate({
        path: "category",

        select: "name categoryCode",

        match: {
          businessId: ownerBusinessId,
        },
      })
      .populate("productCount");
  }

  /* ------------------------------------------------------------------------ */
  /* GET BY CODE IN BUSINESS                                                  */
  /* ------------------------------------------------------------------------ */

  async findByCodeInBusiness(code: string, businessId: string) {
    return SubCategory.findOne({
      businessId: this.toObjectId(businessId, "business ID"),

      subCategoryCode: code.trim().toUpperCase(),
    });
  }

  /* ------------------------------------------------------------------------ */
  /* GET BY NAME AND CATEGORY IN BUSINESS                                     */
  /* ------------------------------------------------------------------------ */

  async findByNameInBusiness(
    name: string,
    categoryId: string,
    businessId: string,
  ) {
    return SubCategory.findOne({
      businessId: this.toObjectId(businessId, "business ID"),

      category: this.toObjectId(categoryId, "category ID"),

      name: name.trim(),
    });
  }

  /* ------------------------------------------------------------------------ */
  /* GET IMPORT RECORDS IN BUSINESS                                           */
  /* ------------------------------------------------------------------------ */

  async findAllForImportInBusiness(businessId: string) {
    return SubCategory.find({
      businessId: this.toObjectId(businessId, "business ID"),

      isActive: true,
    })
      .select("_id name category subCategoryCode")
      .sort({
        name: 1,
        _id: 1,
      })
      .lean();
  }

  /* ------------------------------------------------------------------------ */
  /* CREATE IN BUSINESS                                                       */
  /* ------------------------------------------------------------------------ */

  async createInBusiness(
    businessId: string,
    data: Omit<CreateSubCategoryData, "businessId">,
  ) {
    return SubCategory.create({
      subCategoryCode: data.subCategoryCode,

      name: data.name,

      category: data.category,

      description: data.description ?? "",

      image: data.image ?? "",

      isActive: data.isActive ?? true,

      createdBy: data.createdBy,

      updatedBy: data.updatedBy ?? null,

      businessId: this.toObjectId(businessId, "business ID"),
    });
  }

  /* ------------------------------------------------------------------------ */
  /* UPDATE IN BUSINESS                                                       */
  /* ------------------------------------------------------------------------ */

  async updateInBusiness(
    id: string,
    businessId: string,
    data: UpdateSubCategoryData,
  ) {
    const subCategoryId = this.toObjectId(id, "sub category ID");

    const ownerBusinessId = this.toObjectId(businessId, "business ID");

    /* WHITELIST ALLOWED UPDATE FIELDS */

    const updateData: UpdateSubCategoryData = {};

    if (data.name !== undefined) {
      updateData.name = data.name;
    }

    if (data.category !== undefined) {
      updateData.category = data.category;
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

    if (data.updatedBy !== undefined) {
      updateData.updatedBy = data.updatedBy;
    }

    return SubCategory.findOneAndUpdate(
      {
        _id: subCategoryId,

        businessId: ownerBusinessId,
      },
      {
        $set: updateData,
      },
      {
        new: true,

        runValidators: true,
      },
    )
      .populate({
        path: "category",

        select: "name categoryCode",

        match: {
          businessId: ownerBusinessId,
        },
      })
      .populate("productCount");
  }

  /* ------------------------------------------------------------------------ */
  /* SOFT DELETE IN BUSINESS                                                  */
  /* ------------------------------------------------------------------------ */

  async deleteInBusiness(id: string, businessId: string, userId: string) {
    return SubCategory.findOneAndUpdate(
      {
        _id: this.toObjectId(id, "sub category ID"),

        businessId: this.toObjectId(businessId, "business ID"),
      },
      {
        $set: {
          isActive: false,

          updatedBy: this.toObjectId(userId, "user ID"),
        },
      },
      {
        new: true,

        runValidators: true,
      },
    );
  }

  /* ------------------------------------------------------------------------ */
  /* FIND BUSINESS SPECIFIC CODES                                             */
  /* ------------------------------------------------------------------------ */

  async findCodesInBusiness(businessId: string) {
    return SubCategory.find(
      {
        businessId: this.toObjectId(businessId, "business ID"),
      },
      {
        subCategoryCode: 1,
      },
    ).lean();
  }

  /* ------------------------------------------------------------------------ */
  /* COUNT IN BUSINESS                                                        */
  /* ------------------------------------------------------------------------ */

  async countInBusiness(
    businessId: string,
    isActive?: boolean,
  ): Promise<number> {
    const filter: Record<string, unknown> = {
      businessId: this.toObjectId(businessId, "business ID"),
    };

    if (typeof isActive === "boolean") {
      filter.isActive = isActive;
    }

    return SubCategory.countDocuments(filter);
  }

  /* ======================================================================== */
  /* LEGACY METHODS                                                           */
  /* ======================================================================== */

  /**
   * IMPORTANT:
   *
   * These methods are temporarily preserved
   * for compatibility with existing services.
   *
   * Remove them after migrating Subcategory,
   * Product and Import/Export services.
   *
   * Do not use them in new business-specific APIs.
   */

  /* ------------------------------------------------------------------------ */
  /* LEGACY GET ALL                                                           */
  /* ------------------------------------------------------------------------ */

  /** @deprecated Use findAllInBusiness instead. */
  async findAll(options: FindAllOptions) {
    return this.executeFindAll(options);
  }

  /* ------------------------------------------------------------------------ */
  /* LEGACY GET IMPORT RECORDS                                                */
  /* ------------------------------------------------------------------------ */

  /** @deprecated Use findAllForImportInBusiness instead. */
  async findAllForImport() {
    return SubCategory.find({}).select("_id name category").lean();
  }

  /* ------------------------------------------------------------------------ */
  /* LEGACY GET BY ID                                                         */
  /* ------------------------------------------------------------------------ */

  /** @deprecated Use findByIdInBusiness instead. */
  async findById(id: string) {
    return SubCategory.findById(this.toObjectId(id, "sub category ID"))
      .populate({
        path: "category",

        select: "name categoryCode",
      })
      .populate("productCount");
  }

  /* ------------------------------------------------------------------------ */
  /* LEGACY CREATE                                                            */
  /* ------------------------------------------------------------------------ */

  /** @deprecated Use createInBusiness instead. */
  async create(data: Record<string, unknown>) {
    return SubCategory.create(data);
  }

  /* ------------------------------------------------------------------------ */
  /* LEGACY UPDATE                                                            */
  /* ------------------------------------------------------------------------ */

  /** @deprecated Use updateInBusiness instead. */
  async update(id: string, data: Record<string, unknown>) {
    return SubCategory.findByIdAndUpdate(
      this.toObjectId(id, "sub category ID"),
      data,
      {
        new: true,

        runValidators: true,
      },
    )
      .populate({
        path: "category",

        select: "name categoryCode",
      })
      .populate("productCount");
  }

  /* ------------------------------------------------------------------------ */
  /* LEGACY DELETE                                                            */
  /* ------------------------------------------------------------------------ */

  /** @deprecated Use deleteInBusiness instead. */
  async delete(id: string) {
    return SubCategory.findByIdAndDelete(
      this.toObjectId(id, "sub category ID"),
    );
  }

  /* ------------------------------------------------------------------------ */
  /* GLOBAL CODE LOOKUP                                                       */
  /* ------------------------------------------------------------------------ */

  /**
   * Temporarily required because the legacy
   * global unique subCategoryCode index
   * is still active.
   */
  async findCodes() {
    return SubCategory.find(
      {},
      {
        subCategoryCode: 1,
      },
    ).lean();
  }
}

/* ========================================================================== */
/* EXPORT                                                                     */
/* ========================================================================== */

export default new SubCategoryRepository();
