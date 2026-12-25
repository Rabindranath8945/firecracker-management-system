import type { ClientSession } from "mongoose";
import Business from "../models/business.model.js";

import { IBusiness } from "../interfaces/business.interface.js";

class BusinessRepository {
  /* -------------------------------------------------------------------------- */
  /*                                  Create                                    */
  /* -------------------------------------------------------------------------- */

  async create(data: Partial<IBusiness>, session?: ClientSession) {
    if (!session) return Business.create(data);
    const [business] = await Business.create([data], { session });
    if (!business) throw new Error("Business creation failed.");
    return business;
  }

  /* -------------------------------------------------------------------------- */
  /*                                 Find One                                   */
  /* -------------------------------------------------------------------------- */

  findById(id: string) {
    return Business.findById(id).lean().exec();
  }

  findByBusinessId(businessId: string) {
    return Business.findOne({ businessId }).lean().exec();
  }

  findByOwner(ownerId: string) {
    return Business.find({
      owner: ownerId,
      isActive: true,
    })
      .sort({ createdAt: 1 })
      .lean()
      .exec();
  }

  findByIdAndOwner(id: string, ownerId: string) {
    return Business.findOne({
      _id: id,
      owner: ownerId,
      isActive: true,
    })
      .lean()
      .exec();
  }

  search(query: string) {
    const escapedQuery = query.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    return Business.find({
      isActive: true,
      status: "ACTIVE",

      $or: [
        {
          businessId: {
            $regex: escapedQuery,
            $options: "i",
          },
        },
        {
          name: {
            $regex: escapedQuery,
            $options: "i",
          },
        },
      ],
    })
      .sort({ name: 1 })
      .limit(20)
      .lean()
      .exec();
  }

  /* -------------------------------------------------------------------------- */
  /*                                   Update                                   */
  /* -------------------------------------------------------------------------- */

  update(id: string, data: Partial<IBusiness>) {
    return Business.findByIdAndUpdate(id, data, {
      returnDocument: "after",
    })
      .lean()
      .exec();
  }

  updateByOwner(id: string, ownerId: string, data: Partial<IBusiness>) {
    return Business.findOneAndUpdate(
      {
        _id: id,
        owner: ownerId,
        isActive: true,
        status: "ACTIVE",
      },
      { $set: data },
      {
        returnDocument: "after",
        runValidators: true,
      },
    )
      .lean()
      .exec();
  }

  /* -------------------------------------------------------------------------- */
  /*                                   Delete                                   */
  /* -------------------------------------------------------------------------- */

  delete(id: string) {
    return Business.findByIdAndUpdate(
      id,
      {
        isActive: false,
        status: "INACTIVE",
      },
      {
        new: true,
      },
    ).exec();
  }
}

export default new BusinessRepository();
