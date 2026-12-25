import { Types, type ClientSession } from "mongoose";
import StockTransaction from "../models/stock-transaction.model.js";
import type { IStockTransaction } from "../interfaces/stock-transaction.interface.js";
class StockTransactionRepository {
  private scope(businessId?: string) {
    if (typeof businessId !== "string" || !Types.ObjectId.isValid(businessId))
      throw new Error("Verified stock transaction business required.");
    return { businessId: new Types.ObjectId(businessId) };
  }
  async create(data: Partial<IStockTransaction>, session?: ClientSession) {
    if (
      !(data.businessId instanceof Types.ObjectId) ||
      !session?.inTransaction()
    )
      throw new Error("Scoped stock movement transaction required.");
    const [transaction] = await StockTransaction.create([data], { session });
    if (!transaction) throw new Error("Stock movement not created.");
    return transaction;
  }
  async findByProduct(productId: string, businessId?: string) {
    const scope = this.scope(businessId);
    if (!Types.ObjectId.isValid(productId))
      throw new Error("Invalid product id.");
    return StockTransaction.find({ ...scope, product: productId })
      .sort({ createdAt: -1, _id: 1 })
      .populate({ path: "product", match: scope });
  }
  async findAll(page = 1, limit = 20, businessId?: string) {
    const scope = this.scope(businessId);
    const safePage =
      Number.isSafeInteger(page) && page > 0 ? Math.min(page, 1000000) : 1;
    const safeLimit =
      Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, 100) : 20;
    const [items, total] = await Promise.all([
      StockTransaction.find(scope)
        .populate({ path: "product", match: scope })
        .sort({ createdAt: -1, _id: 1 })
        .skip((safePage - 1) * safeLimit)
        .limit(safeLimit),
      StockTransaction.countDocuments(scope),
    ]);
    return {
      items,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }
}
export default new StockTransactionRepository();
