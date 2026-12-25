import { Types, type ClientSession } from "mongoose";
import StockTransactionRepository from "../repositories/stock-transaction.repository.js";
import type {
  StockTransactionType,
  StockDirection,
} from "../interfaces/stock-transaction.interface.js";
interface StockTransactionInput {
  businessId?: string;
  product: string;
  referenceId?: string;
  referenceNo?: string;
  type: StockTransactionType;
  direction?: StockDirection;
  quantity: number;
  previousStock: number;
  currentStock: number;
  notes?: string;
  createdBy?: string;
}
class StockTransactionService {
  async create(data: StockTransactionInput, session?: ClientSession) {
    if (
      !data.businessId ||
      !Types.ObjectId.isValid(data.businessId) ||
      !data.createdBy ||
      !Types.ObjectId.isValid(data.createdBy) ||
      !Types.ObjectId.isValid(data.product) ||
      (data.referenceId && !Types.ObjectId.isValid(data.referenceId)) ||
      !session?.inTransaction()
    ) {
      throw new Error(
        "Verified business, product, actor and transaction required for stock movement.",
      );
    }
    const expectedDirection =
      data.type === "PURCHASE" ||
      data.type === "OPENING" ||
      data.type === "SALE_RETURN"
        ? "IN"
        : data.type === "SALE" || data.type === "PURCHASE_RETURN"
          ? "OUT"
          : data.direction;
    if (
      !data.direction ||
      expectedDirection !== data.direction ||
      !["IN", "OUT"].includes(data.direction)
    )
      throw new Error("Invalid stock movement direction.");
    if (
      ![data.quantity, data.previousStock, data.currentStock].every(
        Number.isFinite,
      ) ||
      data.quantity <= 0 ||
      data.previousStock < 0 ||
      data.currentStock < 0
    )
      throw new Error("Invalid stock quantity.");
    const delta = data.currentStock - data.previousStock;
    const expectedDelta =
      data.direction === "IN" ? data.quantity : -data.quantity;
    if (
      (data.direction === "IN" ? delta <= 0 : delta >= 0) ||
      Math.abs(delta - expectedDelta) >
        Math.max(1e-8, Math.abs(expectedDelta) * 1e-9)
    )
      throw new Error("Stock movement does not reconcile.");
    return StockTransactionRepository.create(
      {
        businessId: new Types.ObjectId(data.businessId),
        product: new Types.ObjectId(data.product),
        ...(data.referenceId
          ? { referenceId: new Types.ObjectId(data.referenceId) }
          : {}),
        referenceNo: data.referenceNo,
        type: data.type,
        direction: data.direction,
        quantity: data.quantity,
        previousStock: data.previousStock,
        currentStock: data.currentStock,
        notes: data.notes,
        createdBy: new Types.ObjectId(data.createdBy),
      },
      session,
    );
  }
  async getByProduct(productId: string, businessId?: string) {
    return StockTransactionRepository.findByProduct(productId, businessId);
  }
  async getAll(page?: number, limit?: number, businessId?: string) {
    return StockTransactionRepository.findAll(page, limit, businessId);
  }
}
export default new StockTransactionService();
