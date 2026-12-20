import { Schema, model } from "mongoose";

import type { ICategory } from "../interfaces/category.interface.js";

const CategorySchema = new Schema<ICategory>(
  {
    /* ---------------------------------------------------------------------- */
    /* BUSINESS                                                               */
    /* ---------------------------------------------------------------------- */

    businessId: {
      type: Schema.Types.ObjectId,
      ref: "Business",
      required: true,
      immutable: true,
    },

    /* ---------------------------------------------------------------------- */
    /* CATEGORY                                                               */
    /* ---------------------------------------------------------------------- */

    categoryCode: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      uppercase: true,
    },

    name: {
      type: String,
      required: true,
      trim: true,
    },

    description: {
      type: String,
      default: "",
      trim: true,
    },

    image: {
      type: String,
      default: "",
      trim: true,
    },

    isActive: {
      type: Boolean,
      default: true,
    },

    /* ---------------------------------------------------------------------- */
    /* AUDIT                                                                  */
    /* ---------------------------------------------------------------------- */

    createdBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    updatedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  {
    timestamps: true,

    toJSON: {
      virtuals: true,
    },

    toObject: {
      virtuals: true,
    },
  },
);

/* -------------------------------------------------------------------------- */
/* PRODUCT COUNT                                                              */
/* -------------------------------------------------------------------------- */

CategorySchema.virtual("productCount", {
  ref: "Product",
  localField: "_id",
  foreignField: "category",
  count: true,
});

/* -------------------------------------------------------------------------- */
/* EXISTING INDEXES                                                           */
/* -------------------------------------------------------------------------- */

CategorySchema.index(
  {
    name: 1,
  },
  {
    unique: true,
  },
);

CategorySchema.index({
  isActive: 1,
});

/* -------------------------------------------------------------------------- */
/* BUSINESS INDEX                                                            */
/* -------------------------------------------------------------------------- */

CategorySchema.index({
  businessId: 1,
  isActive: 1,
  name: 1,
});

CategorySchema.index(
  {
    businessId: 1,
    name: 1,
  },
  {
    unique: true,
  },
);

CategorySchema.index(
  {
    businessId: 1,
    categoryCode: 1,
  },
  {
    unique: true,
  },
);

/* -------------------------------------------------------------------------- */
/* MODEL                                                                      */
/* -------------------------------------------------------------------------- */

export default model<ICategory>("Category", CategorySchema);
