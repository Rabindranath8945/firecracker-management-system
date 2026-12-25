import { Schema, model } from "mongoose";
import type { IPurchase } from "../interfaces/purchase.interface.js";
import {
  PURCHASE_PAYMENT_METHODS,
  PURCHASE_PAYMENT_STATUS,
} from "../constants/purchase.constants.js";
const purchaseItemSchema = new Schema(
  {
    product: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    quantity: { type: Number, required: true, min: 1 },
    purchasePrice: { type: Number, required: true, min: 0 },
    sellingPrice: { type: Number, required: true, min: 0 },
    discount: { type: Number, default: 0, min: 0, max: 100 },
    gstRate: { type: Number, default: 0, min: 0, max: 100 },
    tax: { type: Number, default: 0, min: 0 },
    subtotal: { type: Number, required: true, min: 0 },
    total: { type: Number, required: true, min: 0 },
  },
  { _id: false },
);
const purchaseSchema = new Schema<IPurchase>(
  {
    businessId: {
      type: Schema.Types.ObjectId,
      ref: "Business",
      required: true,
      immutable: true,
      index: true,
    },
    purchaseNo: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      immutable: true,
    },
    supplier: { type: Schema.Types.ObjectId, ref: "Supplier", required: true },
    invoiceNo: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      immutable: true,
    },
    purchaseDate: { type: Date, required: true },
    dueDate: { type: Date },
    items: {
      type: [purchaseItemSchema],
      required: true,
      validate: {
        validator: (items: unknown[]) => items.length > 0,
        message: "Purchase must contain at least one item.",
      },
    },
    subtotal: { type: Number, required: true, min: 0 },
    taxAmount: { type: Number, default: 0, min: 0 },
    discount: { type: Number, default: 0, min: 0 },
    transportCharge: { type: Number, default: 0, min: 0 },
    grandTotal: { type: Number, required: true, min: 0 },
    paidAmount: { type: Number, default: 0, min: 0 },
    dueAmount: { type: Number, default: 0, min: 0 },
    paymentMethod: {
      type: String,
      enum: PURCHASE_PAYMENT_METHODS,
      default: "CASH",
    },
    paymentStatus: {
      type: String,
      enum: PURCHASE_PAYMENT_STATUS,
      default: "PAID",
    },
    notes: { type: String, trim: true, default: "" },
    isActive: { type: Boolean, default: true },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true, versionKey: false },
);
purchaseSchema.index({ supplier: 1 });
purchaseSchema.index({ purchaseDate: -1 });
purchaseSchema.index({ createdAt: -1 });
purchaseSchema.index({ isActive: 1 });
purchaseSchema.index({ paymentStatus: 1 });
purchaseSchema.index({ businessId: 1, purchaseDate: -1 });
// Install/verify these replacements before dropping the two old global uniques.
purchaseSchema.index({ businessId: 1, purchaseNo: 1 }, { unique: true });
purchaseSchema.index({ businessId: 1, invoiceNo: 1 }, { unique: true });
purchaseSchema.index({
  businessId: 1,
  supplier: 1,
  isActive: 1,
  purchaseDate: -1,
});
export default model<IPurchase>("Purchase", purchaseSchema);
