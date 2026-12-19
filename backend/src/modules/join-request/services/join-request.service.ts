import { Types } from "mongoose";
import mongoose, { type ClientSession } from "mongoose";

import Business from "../../business/models/business.model.js";
import { User } from "../../user/models/user.model.js";

import JoinRequest from "../models/join-request.model.js";
import JoinRequestRepository from "../repositories/join-request.repository.js";
import BusinessRepository from "../../business/repositories/business.repository.js";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import { createJoinRequestSchema } from "../validators/join-request.validator.js";

import UserService from "../../user/services/user.service.js";
import type { UserRole } from "../../user/constants/user.constants.js";

class JoinRequestService {
  /* -------------------------------------------------------------------------- */
  /*                              Join Business                                 */
  /* -------------------------------------------------------------------------- */

  async create(userId: string, data: unknown) {
    if (!Types.ObjectId.isValid(userId)) {
      throw new ApiError(401, "Invalid user.");
    }

    const result = createJoinRequestSchema.safeParse(data);

    if (!result.success) {
      throw new ApiError(400, "Invalid join request.");
    }

    const validated = result.data;

    const user = await UserService.getUserById(userId);

    if (!user || !user.isActive || user.status !== "ACTIVE") {
      throw new ApiError(403, "User account is inactive.");
    }

    const business = await BusinessRepository.findByBusinessId(
      validated.businessId,
    );

    if (!business || !business.isActive || business.status !== "ACTIVE") {
      throw new ApiError(404, "Active business not found.");
    }

    if (business.owner.toString() === userId) {
      throw new ApiError(409, "You already own this business.");
    }

    const existing = await JoinRequestRepository.findPending(
      userId,
      business._id.toString(),
    );

    if (existing) {
      throw new ApiError(409, "Join request already pending.");
    }

    return JoinRequestRepository.create({
      business: business._id,

      user: new Types.ObjectId(userId),

      role: validated.role,

      status: "PENDING",
    });
  }

  /* ------------------------------------------------------------------------ */
  /* Verify Business Owner                                                    */
  /* ------------------------------------------------------------------------ */

  private async verifyOwner(ownerId: string, session?: ClientSession) {
    if (!Types.ObjectId.isValid(ownerId)) {
      throw new ApiError(401, "Invalid user.");
    }

    const owner = await User.findOne({
      _id: ownerId,
      role: "OWNER",
      isActive: true,
      status: "ACTIVE",
    }).session(session ?? null);

    if (!owner) {
      throw new ApiError(
        403,
        "Only an active business owner can manage requests.",
      );
    }

    if (!owner.currentBusiness) {
      throw new ApiError(400, "No business selected.");
    }

    const business = await Business.findOne({
      _id: owner.currentBusiness,
      owner: owner._id,
      isActive: true,
      status: "ACTIVE",
    }).session(session ?? null);

    if (!business) {
      throw new ApiError(
        403,
        "You are not authorized to manage this business.",
      );
    }

    return business;
  }

  /* -------------------------------------------------------------------------- */
  /*                          Pending Requests                                  */
  /* -------------------------------------------------------------------------- */

  async getPending(ownerId: string) {
    const business = await this.verifyOwner(ownerId);

    return JoinRequestRepository.findByBusiness(business._id.toString());
  }

  /* -------------------------------------------------------------------------- */
  /*                              Approve                                       */
  /* -------------------------------------------------------------------------- */

  async approve(id: string, ownerId: string) {
    if (!Types.ObjectId.isValid(id)) {
      throw new ApiError(400, "Invalid join request ID.");
    }

    return mongoose.connection.transaction(async (session) => {
      /* Verify owner */

      const business = await this.verifyOwner(ownerId, session);

      /* Find request belonging to this business */

      const request = await JoinRequest.findOne({
        _id: id,
        business: business._id,
      }).session(session);

      if (!request) {
        throw new ApiError(404, "Join request not found.");
      }

      if (request.status !== "PENDING") {
        throw new ApiError(409, "This request has already been processed.");
      }

      /* Prevent converting another business owner */

      const ownsBusiness = await Business.exists({
        owner: request.user,
      }).session(session);

      if (ownsBusiness) {
        throw new ApiError(409, "This user already owns a business.");
      }

      /* Activate employee */

      const employee = await User.findOneAndUpdate(
        {
          _id: request.user,

          isOwner: false,

          owner: null,

          isActive: true,

          status: "ACTIVE",
        },
        {
          $set: {
            owner: business.owner,

            currentBusiness: business._id,

            role: "CASHIER",

            permissions: ["DASHBOARD", "SALES"],

            isOwner: false,

            isActive: true,

            status: "ACTIVE",

            onboardingCompleted: true,

            updatedBy: business.owner,
          },
        },
        {
          returnDocument: "after",
          runValidators: true,
          session,
        },
      );

      if (!employee) {
        throw new ApiError(
          409,
          "Employee is inactive or already belongs to a business.",
        );
      }

      /* Approve request */

      request.role = "CASHIER";
      request.status = "APPROVED";

      await request.save({ session });

      return request;
    });
  }

  /* -------------------------------------------------------------------------- */
  /*                               Reject                                       */
  /* -------------------------------------------------------------------------- */

  async reject(id: string, ownerId: string) {
    if (!Types.ObjectId.isValid(id)) {
      throw new ApiError(400, "Invalid join request ID.");
    }

    const business = await this.verifyOwner(ownerId);

    const request = await JoinRequest.findOneAndUpdate(
      {
        _id: id,

        business: business._id,

        status: "PENDING",
      },
      {
        $set: {
          status: "REJECTED",
        },
      },
      {
        returnDocument: "after",
        runValidators: true,
      },
    );

    if (!request) {
      throw new ApiError(404, "Pending join request not found.");
    }

    return request;
  }
}

export default new JoinRequestService();
