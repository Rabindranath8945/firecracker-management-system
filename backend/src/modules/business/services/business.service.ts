import mongoose, { Types } from "mongoose";
import { ensureOwnedBusinessSettings } from "../../settings/helpers/settings-initialization.js";

import BusinessRepository from "../repositories/business.repository.js";
import { User } from "../../user/models/user.model.js";
import UserService from "../../user/services/user.service.js";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import { BUSINESS_STATUS } from "../constants/business.constants.js";

import {
  createBusinessSchema,
  updateBusinessSchema,
} from "../validators/business.validator.js";

import type { IBusiness } from "../interfaces/business.interface.js";

class BusinessService {
  /* ------------------------------------------------------------------------ */
  /* Create Business                                                          */
  /* ------------------------------------------------------------------------ */

  async create(data: unknown, ownerId: string): Promise<IBusiness> {
    if (!Types.ObjectId.isValid(ownerId)) {
      throw new Error("Invalid owner ID.");
    }

    const validatedData = createBusinessSchema.parse(data);

    const businessId = await this.generateBusinessId();

    // Commit the business and its settings together. No orphan business if
    // default configuration fails. Keep the existing authorized current-
    // business selection workflow after commit.
    const session = await mongoose.startSession();
    let business: IBusiness;
    try {
      const created = await session.withTransaction(
        async () => {
          const owner = await User.findOneAndUpdate(
            {
              _id: ownerId,
              owner: null,
              role: "OWNER",
              isActive: true,
              status: "ACTIVE",
            },
            { $inc: { tokenVersion: 1 } },
            { session },
          );
          if (!owner)
            throw new ApiError(
              403,
              "Only an independent owner may create a business.",
            );
          const row = await BusinessRepository.create(
            {
              ...validatedData,
              owner: new Types.ObjectId(ownerId),
              createdBy: new Types.ObjectId(ownerId),
              businessId,
              status: BUSINESS_STATUS[0],
              isActive: true,
            },
            session,
          );
          await ensureOwnedBusinessSettings(String(row._id), ownerId, session);
          return row;
        },
        {
          readPreference: "primary",
          readConcern: { level: "snapshot" },
          writeConcern: { w: "majority" },
        },
      );
      if (!created) throw new Error("Business creation transaction failed.");
      business = created;
    } finally {
      await session.endSession();
    }

    // Make the newly created business current.
    await UserService.setCurrentBusiness(ownerId, String(business._id));

    return business;
  }

  /* ------------------------------------------------------------------------ */
  /* Get My Businesses                                                        */
  /* ------------------------------------------------------------------------ */

  async getMyBusinesses(userId: string) {
    return UserService.getAccessibleBusinesses(userId);
  }

  /* ------------------------------------------------------------------------ */
  /* Get Current Business                                                     */
  /* ------------------------------------------------------------------------ */

  async getCurrentBusiness(userId: string) {
    return UserService.getAuthorizedCurrentBusiness(userId);
  }
  /* ------------------------------------------------------------------------ */
  /* Search Business                                                          */
  /* ------------------------------------------------------------------------ */

  async search(query: string) {
    const value = query.trim();

    if (value.length < 2 || value.length > 100) {
      throw new ApiError(
        400,
        "Search query must contain between 2 and 100 characters.",
      );
    }

    return BusinessRepository.search(value);
  }

  /* ------------------------------------------------------------------------ */
  /* Update Business                                                          */
  /* ------------------------------------------------------------------------ */

  async update(id: string, data: unknown, updatedBy: string) {
    if (!Types.ObjectId.isValid(id) || !Types.ObjectId.isValid(updatedBy)) {
      throw new ApiError(400, "Invalid business or user.");
    }

    const result = updateBusinessSchema.safeParse(data);

    if (!result.success) {
      throw new ApiError(400, "Invalid business information.");
    }

    const business = await BusinessRepository.updateByOwner(id, updatedBy, {
      ...result.data,
      updatedBy: new Types.ObjectId(updatedBy),
    });

    if (!business) {
      throw new ApiError(404, "Accessible business not found.");
    }

    return business;
  }

  /* ------------------------------------------------------------------------ */
  /* Delete Business                                                          */
  /* ------------------------------------------------------------------------ */

  async delete(id: string, deletedBy: string): Promise<IBusiness> {
    if (!Types.ObjectId.isValid(id)) {
      throw new Error("Invalid business ID.");
    }

    if (!Types.ObjectId.isValid(deletedBy)) {
      throw new Error("Invalid user ID.");
    }

    /*
     * Repository expects string IDs.
     */
    const existingBusiness = await BusinessRepository.findByIdAndOwner(
      id,
      deletedBy,
    );

    if (!existingBusiness) {
      throw new Error(
        "Business not found or you do not have permission to delete it.",
      );
    }

    const business = await BusinessRepository.delete(id);

    if (!business) {
      throw new Error("Business could not be deleted.");
    }

    return business;
  }

  /* ------------------------------------------------------------------------ */
  /* Switch Business                                                          */
  /* ------------------------------------------------------------------------ */

  async switchBusiness(userId: string, businessId: string) {
    const result = await UserService.selectBusiness(userId, businessId);

    return result.business;
  }

  /* ------------------------------------------------------------------------ */
  /* Generate Business ID                                                     */
  /* ------------------------------------------------------------------------ */

  private async generateBusinessId(): Promise<string> {
    while (true) {
      const businessId = `MTS-${this.randomCode(6)}`;

      const existing = await BusinessRepository.findByBusinessId(businessId);

      if (!existing) {
        return businessId;
      }
    }
  }

  /* ------------------------------------------------------------------------ */
  /* Random Code                                                              */
  /* ------------------------------------------------------------------------ */

  private randomCode(length: number): string {
    const characters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

    let result = "";

    for (let i = 0; i < length; i++) {
      result += characters.charAt(
        Math.floor(Math.random() * characters.length),
      );
    }

    return result;
  }
}

export default new BusinessService();
