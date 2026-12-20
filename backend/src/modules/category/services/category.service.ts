import { Types } from "mongoose";

import CategoryRepository from "../repositories/category.repository.js";

import { generateSequenceCode } from "../../../common/utils/generate-code.js";

import type {
  CreateCategoryDto,
  UpdateCategoryDto,
} from "../validators/category.validator.js";

import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";

/* -------------------------------------------------------------------------- */
/* TYPES                                                                      */
/* -------------------------------------------------------------------------- */

interface CategoryQuery {
  page?: number;
  limit?: number;
  search?: string;
  sort?: string;
  order?: "asc" | "desc";
  isActive?: boolean;
}

type CreateCategoryInput = Omit<CreateCategoryDto, "categoryCode">;

type UpdateCategoryInput = Omit<UpdateCategoryDto, "categoryCode">;

/* -------------------------------------------------------------------------- */
/* SERVICE                                                                    */
/* -------------------------------------------------------------------------- */

class CategoryService {
  /* ------------------------------------------------------------------------ */
  /* CREATE                                                                   */
  /* ------------------------------------------------------------------------ */

  async create(data: CreateCategoryInput, workspace: BusinessWorkspace) {
    const categoryCode = await this.generateCategoryCode();

    return CategoryRepository.create({
      ...data,

      categoryCode,

      businessId: new Types.ObjectId(workspace.businessId),

      createdBy: new Types.ObjectId(workspace.userId),
    });
  }

  /* ------------------------------------------------------------------------ */
  /* GET ALL                                                                  */
  /* ------------------------------------------------------------------------ */

  async getAll(query: CategoryQuery, businessId: string) {
    return CategoryRepository.findAll(businessId, {
      page: query.page ?? 1,

      limit: query.limit ?? 20,

      search: query.search?.trim() || undefined,

      sort: query.sort ?? "name",

      order: query.order ?? "asc",

      isActive: query.isActive,
    });
  }

  /* ------------------------------------------------------------------------ */
  /* GET BY ID                                                                */
  /* ------------------------------------------------------------------------ */

  async getById(id: string, businessId: string) {
    if (!Types.ObjectId.isValid(id)) {
      return null;
    }

    return CategoryRepository.findByIdInBusiness(id, businessId);
  }

  /* ------------------------------------------------------------------------ */
  /* UPDATE                                                                   */
  /* ------------------------------------------------------------------------ */

  async update(
    id: string,
    data: UpdateCategoryInput,
    workspace: BusinessWorkspace,
  ) {
    if (!Types.ObjectId.isValid(id)) {
      return null;
    }

    return CategoryRepository.updateInBusiness(
      id,

      workspace.businessId,

      {
        ...data,

        updatedBy: new Types.ObjectId(workspace.userId),
      },
    );
  }

  /* ------------------------------------------------------------------------ */
  /* SOFT DELETE                                                              */
  /* ------------------------------------------------------------------------ */

  async delete(id: string, workspace: BusinessWorkspace) {
    if (!Types.ObjectId.isValid(id)) {
      return null;
    }

    return CategoryRepository.updateInBusiness(
      id,

      workspace.businessId,

      {
        isActive: false,

        updatedBy: new Types.ObjectId(workspace.userId),
      },
    );
  }

  /* ------------------------------------------------------------------------ */
  /* GENERATE CATEGORY CODE                                                   */
  /* ------------------------------------------------------------------------ */

  private async generateCategoryCode() {
    const categories = await CategoryRepository.findCodes();

    return generateSequenceCode(
      categories.map((item) => item.categoryCode),

      "CAT",
    );
  }
}

export default new CategoryService();
