import { Schema, model } from "mongoose";
import type { IStockTransaction } from "../interfaces/stock-transaction.interface.js";
import { STOCK_TRANSACTION_TYPES } from "../constants/stock-transaction.constants.js";
const schema = new Schema<IStockTransaction>(
  {
    businessId: {
      type: Schema.Types.ObjectId,
      ref: "Business",
      required: true,
      immutable: true,
    },
    product: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    referenceId: { type: Schema.Types.ObjectId },
    referenceNo: String,
    type: { type: String, enum: STOCK_TRANSACTION_TYPES, required: true },
    direction: { type: String, enum: ["IN", "OUT"], required: true },
    quantity: { type: Number, required: true, min: Number.MIN_VALUE },
    previousStock: { type: Number, required: true, min: 0 },
    currentStock: { type: Number, required: true, min: 0 },
    notes: String,
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true, versionKey: false },
);
schema.index({ product: 1, createdAt: -1 });
schema.index({ businessId: 1, product: 1, createdAt: -1 });
schema.index({ businessId: 1, createdAt: -1 });
schema.index({ businessId: 1, referenceId: 1 });
export default model<IStockTransaction>("StockTransaction", schema);
