import type { Document, Types } from "mongoose";

export interface IProduct extends Document {
  /* -------------------------------------------------------------------------- */
  /*                             Business Ownership                             */
  /* -------------------------------------------------------------------------- */

  businessId: Types.ObjectId;

  /* -------------------------------------------------------------------------- */
  /*                              Product Identity                              */
  /* -------------------------------------------------------------------------- */

  productCode: string;

  name: string;

  category?: Types.ObjectId;

  subCategory?: Types.ObjectId;

  barcode?: string;

  hsnCode?: string;

  brand?: string;

  unit: string;

  /* -------------------------------------------------------------------------- */
  /*                                  Pricing                                   */
  /* -------------------------------------------------------------------------- */

  purchasePrice: number;

  sellingPrice: number;

  tax: number;

  /* -------------------------------------------------------------------------- */
  /*                                 Inventory                                  */
  /* -------------------------------------------------------------------------- */

  stock: number;

  minimumStock: number;

  /* -------------------------------------------------------------------------- */
  /*                            Additional Information                          */
  /* -------------------------------------------------------------------------- */

  description?: string;

  image?: string;

  /* -------------------------------------------------------------------------- */
  /*                                   Status                                   */
  /* -------------------------------------------------------------------------- */

  isActive: boolean;

  isDeleted: boolean;

  deletedAt: Date | null;

  deletedBy: Types.ObjectId | null;

  /* -------------------------------------------------------------------------- */
  /*                                    Audit                                   */
  /* -------------------------------------------------------------------------- */

  createdBy: Types.ObjectId;

  updatedBy?: Types.ObjectId | null;

  createdAt: Date;

  updatedAt: Date;
}
