import { Types } from "mongoose";

import SubCategoryRepository from "../repositories/sub-category.repository.js";

import CategoryRepository from "../../category/repositories/category.repository.js";

import { generateSequenceCode } from "../../../common/utils/generate-code.js";

import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";

import type {
  CreateSubCategoryDto,
  UpdateSubCategoryDto,
} from "../validators/sub-category.validator.js";

/* ========================================================================== */
/* TYPES                                                                      */
/* ========================================================================== */

interface SubCategoryQuery {
  page?: number;
  limit?: number;
  search?: string;
  sort?: string;
  order?: "asc" | "desc";
  category?: string;
  isActive?: boolean;
}

type CreateSubCategoryInput = Omit<CreateSubCategoryDto, "subCategoryCode">;

type UpdateSubCategoryInput = Omit<UpdateSubCategoryDto, "subCategoryCode">;

/* ========================================================================== */
/* SERVICE ERROR                                                              */
/* ========================================================================== */

export class SubCategoryServiceError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
  ) {
    super(message);

    this.name = "SubCategoryServiceError";
  }
}

/* ========================================================================== */
/* SERVICE                                                                    */
/* ========================================================================== */

class SubCategoryService {
  /* ------------------------------------------------------------------------ */
  /* VALIDATE OBJECT ID                                                       */
  /* ------------------------------------------------------------------------ */

  private validateObjectId(value: string, fieldName: string): Types.ObjectId {
    if (!Types.ObjectId.isValid(value)) {
      throw new SubCategoryServiceError(`Invalid ${fieldName}.`, 400);
    }

    return new Types.ObjectId(value);
  }

  /* ------------------------------------------------------------------------ */
  /* VALIDATE WORKSPACE                                                       */
  /* ------------------------------------------------------------------------ */

  private validateWorkspace(workspace: BusinessWorkspace): void {
    if (
      !workspace ||
      !Types.ObjectId.isValid(workspace.userId) ||
      !Types.ObjectId.isValid(workspace.businessId) ||
      !Types.ObjectId.isValid(workspace.ownerId)
    ) {
      throw new SubCategoryServiceError("Invalid business workspace.", 403);
    }
  }

  /* ------------------------------------------------------------------------ */
  /* VALIDATE PARENT CATEGORY                                                 */
  /* ------------------------------------------------------------------------ */

  private async validateParentCategory(
    categoryId: string,
    businessId: string,
    requireActive = true,
  ) {
    this.validateObjectId(categoryId, "category ID");

    const category = await CategoryRepository.findByIdInBusiness(
      categoryId,
      businessId,
    );

    if (!category) {
      throw new SubCategoryServiceError("Category not found.", 404);
    }

    if (requireActive && !category.isActive) {
      throw new SubCategoryServiceError("Selected category is inactive.", 409);
    }

    return category;
  }

  /* ------------------------------------------------------------------------ */
  /* CHECK DUPLICATE KEY ERROR                                                */
  /* ------------------------------------------------------------------------ */

  private isDuplicateKeyError(error: unknown): boolean {
    return (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === 11000
    );
  }

  /* ------------------------------------------------------------------------ */
  /* GENERATE SUB CATEGORY CODE                                               */
  /* ------------------------------------------------------------------------ */

  private async generateSubCategoryCode(): Promise<string> {
    /*
     * Global lookup is temporarily required
     * because subCategoryCode still has a
     * global unique MongoDB index.
     *
     * Replace this with atomic business-specific
     * numbering after the numbering migration.
     */

    const subCategories = await SubCategoryRepository.findCodes();

    return generateSequenceCode(
      subCategories.map((item) => item.subCategoryCode),
      "SUB",
    );
  }

  /* ------------------------------------------------------------------------ */
  /* CREATE                                                                   */
  /* ------------------------------------------------------------------------ */

  async create(data: CreateSubCategoryInput, workspace: BusinessWorkspace) {
    this.validateWorkspace(workspace);

    const { businessId, userId } = workspace;

    const categoryId = this.validateObjectId(data.category, "category ID");

    /* VALIDATE PARENT CATEGORY */

    await this.validateParentCategory(data.category, businessId, true);

    /* VALIDATE NAME */

    const name = data.name.trim();

    if (name.length < 2 || name.length > 100) {
      throw new SubCategoryServiceError(
        "Sub category name must contain 2 to 100 characters.",
        400,
      );
    }

    /* CHECK DUPLICATE NAME */

    const existing = await SubCategoryRepository.findByNameInBusiness(
      name,
      data.category,
      businessId,
    );

    if (existing) {
      throw new SubCategoryServiceError(
        "Sub category already exists in this category.",
        409,
      );
    }

    /* GENERATE CODE */

    const subCategoryCode = await this.generateSubCategoryCode();

    /* CREATE BUSINESS SPECIFIC RECORD */

    try {
      return await SubCategoryRepository.createInBusiness(businessId, {
        subCategoryCode,

        name,

        category: categoryId,

        description: data.description?.trim() ?? "",

        image: data.image?.trim() ?? "",

        isActive: data.isActive ?? true,

        createdBy: new Types.ObjectId(userId),

        updatedBy: null,
      });
    } catch (error: unknown) {
      if (this.isDuplicateKeyError(error)) {
        throw new SubCategoryServiceError(
          "Sub category name or code already exists. Please refresh and retry.",
          409,
        );
      }

      throw error;
    }
  }

  /* ------------------------------------------------------------------------ */
  /* GET ALL                                                                  */
  /* ------------------------------------------------------------------------ */

  async getAll(query: SubCategoryQuery, workspace: BusinessWorkspace) {
    this.validateWorkspace(workspace);

    const { businessId } = workspace;

    /* VALIDATE OPTIONAL CATEGORY FILTER */

    if (query.category !== undefined) {
      await this.validateParentCategory(query.category, businessId, false);
    }

    /* BUSINESS SPECIFIC QUERY */

    return SubCategoryRepository.findAllInBusiness(businessId, {
      page: query.page ?? 1,

      limit: query.limit ?? 20,

      search: query.search?.trim() || undefined,

      sort: query.sort ?? "name",

      order: query.order ?? "asc",

      category: query.category,

      isActive: query.isActive,
    });
  }

  /* ------------------------------------------------------------------------ */
  /* GET BY ID                                                                */
  /* ------------------------------------------------------------------------ */

  async getById(id: string, workspace: BusinessWorkspace) {
    this.validateWorkspace(workspace);

    this.validateObjectId(id, "sub category ID");

    const subCategory = await SubCategoryRepository.findByIdInBusiness(
      id,
      workspace.businessId,
    );

    if (!subCategory) {
      throw new SubCategoryServiceError("Sub category not found.", 404);
    }

    return subCategory;
  }

  /* ------------------------------------------------------------------------ */
  /* UPDATE                                                                   */
  /* ------------------------------------------------------------------------ */

  async update(
    id: string,
    data: UpdateSubCategoryInput,
    workspace: BusinessWorkspace,
  ) {
    this.validateWorkspace(workspace);

    this.validateObjectId(id, "sub category ID");

    const { businessId, userId } = workspace;

    /* FIND EXISTING BUSINESS RECORD */

    const existing = await SubCategoryRepository.findByIdInBusiness(
      id,
      businessId,
    );

    if (!existing) {
      throw new SubCategoryServiceError("Sub category not found.", 404);
    }

    /* GET ORIGINAL PARENT CATEGORY ID */

    const existingCategory =
      existing.populated("category") ?? existing.category;

    if (!(existingCategory instanceof Types.ObjectId)) {
      throw new SubCategoryServiceError(
        "Existing parent category is invalid.",
        409,
      );
    }

    const existingCategoryId = existingCategory.toHexString();

    /* PROTECT PARENT CATEGORY RELATIONSHIP */

    if (data.category !== undefined) {
      const requestedCategoryId = this.validateObjectId(
        data.category,
        "category ID",
      );

      if (!requestedCategoryId.equals(existingCategory)) {
        throw new SubCategoryServiceError(
          "Changing the parent category is temporarily restricted to protect existing product relationships.",
          409,
        );
      }
    }

    /* VALIDATE EXISTING PARENT */

    await this.validateParentCategory(
      existingCategoryId,
      businessId,
      data.isActive === true,
    );

    /* VALIDATE NAME */

    const name = data.name !== undefined ? data.name.trim() : existing.name;

    if (name.length < 2 || name.length > 100) {
      throw new SubCategoryServiceError(
        "Sub category name must contain 2 to 100 characters.",
        400,
      );
    }

    /* CHECK DUPLICATE NAME */

    if (name !== existing.name) {
      const duplicate = await SubCategoryRepository.findByNameInBusiness(
        name,
        existingCategoryId,
        businessId,
      );

      if (duplicate && String(duplicate._id) !== id) {
        throw new SubCategoryServiceError(
          "Sub category already exists in this category.",
          409,
        );
      }
    }

    /* PREPARE ALLOWED UPDATE FIELDS */

    const updateData: {
      name?: string;
      description?: string;
      image?: string;
      isActive?: boolean;
      updatedBy: Types.ObjectId;
    } = {
      updatedBy: new Types.ObjectId(userId),
    };

    if (data.name !== undefined) {
      updateData.name = name;
    }

    if (data.description !== undefined) {
      updateData.description = data.description.trim();
    }

    if (data.image !== undefined) {
      updateData.image = data.image.trim();
    }

    if (data.isActive !== undefined) {
      updateData.isActive = data.isActive;
    }

    /* BUSINESS SPECIFIC UPDATE */

    try {
      const updated = await SubCategoryRepository.updateInBusiness(
        id,
        businessId,
        updateData,
      );

      if (!updated) {
        throw new SubCategoryServiceError("Sub category not found.", 404);
      }

      return updated;
    } catch (error: unknown) {
      if (this.isDuplicateKeyError(error)) {
        throw new SubCategoryServiceError(
          "Sub category already exists in this category.",
          409,
        );
      }

      throw error;
    }
  }

  /* ------------------------------------------------------------------------ */
  /* SOFT DELETE                                                              */
  /* ------------------------------------------------------------------------ */

  async delete(id: string, workspace: BusinessWorkspace) {
    this.validateWorkspace(workspace);

    this.validateObjectId(id, "sub category ID");

    const { businessId, userId } = workspace;

    /* FIND EXISTING BUSINESS RECORD */

    const existing = await SubCategoryRepository.findByIdInBusiness(
      id,
      businessId,
    );

    if (!existing) {
      throw new SubCategoryServiceError("Sub category not found.", 404);
    }

    /* ALREADY INACTIVE */

    if (!existing.isActive) {
      return existing;
    }

    /* BUSINESS SPECIFIC SOFT DELETE */

    const deleted = await SubCategoryRepository.deleteInBusiness(
      id,
      businessId,
      userId,
    );

    if (!deleted) {
      throw new SubCategoryServiceError("Sub category not found.", 404);
    }

    return deleted;
  }
}

/* ========================================================================== */
/* EXPORT                                                                     */
/* ========================================================================== */

export default new SubCategoryService();
