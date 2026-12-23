import { Schema, model } from "mongoose";
import type { ISupplier } from "../interfaces/supplier.interface.js";

const supplierSchema = new Schema<ISupplier>(
  {
    businessId: {
      type: Schema.Types.ObjectId,
      ref: "Business",
      required: true,
      immutable: true,
    },
    supplierCode: { type: String, required: true, trim: true, uppercase: true },
    name: { type: String, required: true, trim: true },
    mobile: { type: String, required: true, trim: true },
    alternateMobile: { type: String, trim: true, default: "" },
    email: { type: String, trim: true, lowercase: true, default: "" },
    gstNo: { type: String, trim: true, uppercase: true, default: "" },
    address: { type: String, trim: true, default: "" },
    city: { type: String, trim: true, default: "" },
    state: { type: String, trim: true, default: "" },
    pinCode: { type: String, trim: true, default: "" },
    openingBalance: { type: Number, default: 0, min: 0 },
    notes: { type: String, trim: true, default: "" },
    isActive: { type: Boolean, default: true },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true },
);

supplierSchema.index({ name: 1 });
supplierSchema.index({ businessId: 1, supplierCode: 1 }, { unique: true });
supplierSchema.index({ businessId: 1, isActive: 1, name: 1 });
// Existing duplicate mobile numbers rule out a hard unique mobile index.
export default model<ISupplier>("Supplier", supplierSchema);
