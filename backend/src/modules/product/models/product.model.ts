import { Schema, model } from "mongoose";

import type { IProduct } from "../interfaces/product.interface.js";

/* ========================================================================== */
/* PRODUCT SCHEMA                                                             */
/* ========================================================================== */

const ProductSchema = new Schema<IProduct>(
  {
    /* ---------------------------------------------------------------------- */
    /* Business Ownership                                                     */
    /* ---------------------------------------------------------------------- */

    businessId: {
      type: Schema.Types.ObjectId,

      ref: "Business",

      required: true,

      immutable: true,
    },

    /* ---------------------------------------------------------------------- */
    /* Product Identity                                                       */
    /* ---------------------------------------------------------------------- */

    productCode: {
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

      minlength: 2,

      maxlength: 150,
    },

    category: {
      type: Schema.Types.ObjectId,

      ref: "Category",
    },

    subCategory: {
      type: Schema.Types.ObjectId,

      ref: "SubCategory",
    },

    barcode: {
      type: String,

      trim: true,

      set: (value: string | null | undefined) => {
        if (typeof value !== "string") {
          return undefined;
        }

        return value.trim() || undefined;
      },
    },

    hsnCode: {
      type: String,

      default: "",

      trim: true,

      uppercase: true,
    },

    brand: {
      type: String,

      default: "",

      trim: true,
    },

    unit: {
      type: String,

      required: true,

      default: "PCS",

      trim: true,

      uppercase: true,
    },

    /* ---------------------------------------------------------------------- */
    /* Pricing                                                                */
    /* ---------------------------------------------------------------------- */

    purchasePrice: {
      type: Number,

      required: true,

      min: 0,

      validate: {
        validator: Number.isFinite,

        message: "Purchase price must be a finite number.",
      },
    },

    sellingPrice: {
      type: Number,

      required: true,

      min: 0,

      validate: {
        validator: Number.isFinite,

        message: "Selling price must be a finite number.",
      },
    },

    tax: {
      type: Number,

      default: 0,

      min: 0,

      max: 100,

      validate: {
        validator: Number.isFinite,

        message: "Tax must be a finite number.",
      },
    },

    /* ---------------------------------------------------------------------- */
    /* Inventory                                                              */
    /* ---------------------------------------------------------------------- */

    stock: {
      type: Number,

      default: 0,

      min: 0,

      validate: {
        validator: Number.isFinite,

        message: "Stock must be a finite number.",
      },
    },

    minimumStock: {
      type: Number,

      default: 0,

      min: 0,

      validate: {
        validator: Number.isFinite,

        message: "Minimum stock must be a finite number.",
      },
    },

    /* ---------------------------------------------------------------------- */
    /* Additional Information                                                 */
    /* ---------------------------------------------------------------------- */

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

    /* ---------------------------------------------------------------------- */
    /* Status                                                                 */
    /* ---------------------------------------------------------------------- */

    isActive: {
      type: Boolean,

      required: true,

      default: true,
    },

    isDeleted: {
      type: Boolean,

      required: true,

      default: false,
    },

    deletedAt: {
      type: Date,

      default: null,
    },

    deletedBy: {
      type: Schema.Types.ObjectId,

      ref: "User",

      default: null,
    },

    /* ---------------------------------------------------------------------- */
    /* Audit                                                                  */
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
  },
);

/* ========================================================================== */
/* EXISTING INDEXES — PRESERVE FOR COMPATIBILITY                               */
/* ========================================================================== */

ProductSchema.index(
  {
    barcode: 1,
  },
  {
    unique: true,

    sparse: true,
  },
);

ProductSchema.index(
  {
    subCategory: 1,

    name: 1,
  },
  {
    unique: true,
  },
);

ProductSchema.index({
  category: 1,
});

ProductSchema.index({
  subCategory: 1,
});

ProductSchema.index({
  isDeleted: 1,

  deletedAt: 1,
});

/* ========================================================================== */
/* BUSINESS-SCOPED INDEXES                                                    */
/* ========================================================================== */

/* Business Product Code */

ProductSchema.index(
  {
    businessId: 1,

    productCode: 1,
  },
  {
    unique: true,
  },
);

/* Business Barcode */

ProductSchema.index(
  {
    businessId: 1,

    barcode: 1,
  },
  {
    unique: true,

    partialFilterExpression: {
      barcode: {
        $type: "string",

        $gt: "",
      },
    },
  },
);

/* Business Product Name */

ProductSchema.index(
  {
    businessId: 1,

    category: 1,

    subCategory: 1,

    name: 1,
  },
  {
    unique: true,
  },
);

/* Business Product Listing */

ProductSchema.index({
  businessId: 1,

  isDeleted: 1,

  isActive: 1,

  name: 1,
});

/* Business Category Filtering */

ProductSchema.index({
  businessId: 1,

  category: 1,
});

/* Business Subcategory Filtering */

ProductSchema.index({
  businessId: 1,

  subCategory: 1,
});

/* Business Inventory Filtering */

ProductSchema.index({
  businessId: 1,

  stock: 1,
});

/* ========================================================================== */
/* EXPORT                                                                     */
/* ========================================================================== */

export default model<IProduct>(
  "Product",

  ProductSchema,
);
