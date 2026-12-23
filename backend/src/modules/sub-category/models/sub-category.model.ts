import { Schema, model } from "mongoose";

import type { ISubCategory } from "../interfaces/sub-category.interface.js";

/* ========================================================================== */
/* SCHEMA                                                                     */
/* ========================================================================== */

const SubCategorySchema = new Schema<ISubCategory>(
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
    /* SUB CATEGORY CODE                                                      */
    /* ---------------------------------------------------------------------- */

    subCategoryCode: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      uppercase: true,
    },

    /* ---------------------------------------------------------------------- */
    /* NAME                                                                   */
    /* ---------------------------------------------------------------------- */

    name: {
      type: String,
      required: true,
      trim: true,
    },

    /* ---------------------------------------------------------------------- */
    /* PARENT CATEGORY                                                        */
    /* ---------------------------------------------------------------------- */

    category: {
      type: Schema.Types.ObjectId,
      ref: "Category",
      required: true,
    },

    /* ---------------------------------------------------------------------- */
    /* DESCRIPTION                                                            */
    /* ---------------------------------------------------------------------- */

    description: {
      type: String,
      default: "",
      trim: true,
    },

    /* ---------------------------------------------------------------------- */
    /* IMAGE                                                                  */
    /* ---------------------------------------------------------------------- */

    image: {
      type: String,
      default: "",
      trim: true,
    },

    /* ---------------------------------------------------------------------- */
    /* STATUS                                                                 */
    /* ---------------------------------------------------------------------- */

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

/* ========================================================================== */
/* PRODUCT COUNT                                                              */
/* ========================================================================== */

/**
 * Counts products assigned to this sub-category.
 *
 * Business-specific filtering will be enforced
 * after the Product ownership migration.
 */

SubCategorySchema.virtual("productCount", {
  ref: "Product",
  localField: "_id",
  foreignField: "subCategory",
  count: true,
});

/* ========================================================================== */
/* LEGACY INDEXES                                                             */
/* ========================================================================== */

/**
 * Preserve existing indexes until Product,
 * Import/Export and numbering migration
 * are completed.
 */

SubCategorySchema.index(
  {
    category: 1,
    name: 1,
  },
  {
    unique: true,
  },
);

SubCategorySchema.index({
  category: 1,
});

SubCategorySchema.index({
  isActive: 1,
});

/* ========================================================================== */
/* BUSINESS SPECIFIC INDEXES                                                  */
/* ========================================================================== */

/**
 * Prevent duplicate sub-category codes
 * within the same business.
 */

SubCategorySchema.index(
  {
    businessId: 1,
    subCategoryCode: 1,
  },
  {
    unique: true,
  },
);

/**
 * Prevent duplicate sub-category names
 * within the same business and parent category.
 */

SubCategorySchema.index(
  {
    businessId: 1,
    category: 1,
    name: 1,
  },
  {
    unique: true,
  },
);

/**
 * Optimize business-specific category lookup,
 * status filtering and alphabetical sorting.
 */

SubCategorySchema.index({
  businessId: 1,
  category: 1,
  isActive: 1,
  name: 1,
});

/* ========================================================================== */
/* MODEL                                                                      */
/* ========================================================================== */

export default model<ISubCategory>("SubCategory", SubCategorySchema);
