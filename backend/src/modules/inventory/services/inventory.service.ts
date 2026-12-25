import { Types, type ClientSession } from "mongoose";
import Product from "../../product/models/product.model.js";
import ProductRepository from "../../product/repositories/product.repository.js";
import StockTransactionService from "../../stock-transaction/services/stock-transaction.service.js";
import type {
  StockDirection,
  StockTransactionType,
} from "../../stock-transaction/interfaces/stock-transaction.interface.js";
interface Movement {
  type: StockTransactionType;
  businessId?: string;
  createdBy?: string;
  referenceId?: string;
  referenceNo?: string;
  notes?: string;
}
class InventoryService {
  private async apply(
    productId: string,
    quantity: number,
    transaction: Movement,
    direction: StockDirection,
    session?: ClientSession,
  ) {
    if (
      !transaction.businessId ||
      !Types.ObjectId.isValid(transaction.businessId) ||
      !transaction.createdBy ||
      !Types.ObjectId.isValid(transaction.createdBy) ||
      !session?.inTransaction()
    ) {
      throw new Error(
        "Verified inventory business, actor and active transaction required.",
      );
    }
    if (
      !Types.ObjectId.isValid(productId) ||
      !Number.isFinite(quantity) ||
      quantity <= 0
    )
      throw new Error("Invalid stock movement.");
    const product = await Product.findOne({
      _id: productId,
      businessId: transaction.businessId,
      isDeleted: false,
      isActive: true,
    })
      .session(session)
      .exec();
    if (!product) throw new Error("Active product not found in this business.");
    const previousStock = product.stock;
    if (!Number.isFinite(previousStock) || previousStock < 0)
      throw new Error("Invalid product stock.");
    if (direction === "OUT" && previousStock < quantity)
      throw new Error(`Insufficient stock for '${product.name}'.`);
    const updated =
      direction === "IN"
        ? await ProductRepository.increaseStockInBusiness(
            productId,
            transaction.businessId,
            quantity,
            session,
          )
        : await ProductRepository.decreaseStockInBusiness(
            productId,
            transaction.businessId,
            quantity,
            session,
          );
    if (!updated) throw new Error("Stock update failed.");
    await StockTransactionService.create(
      {
        businessId: transaction.businessId,
        product: productId,
        referenceId: transaction.referenceId,
        referenceNo: transaction.referenceNo,
        type: transaction.type,
        direction,
        quantity,
        previousStock,
        currentStock: updated.stock,
        createdBy: transaction.createdBy,
        notes: transaction.notes,
      },
      session,
    );
    // Notification is a post-commit workflow responsibility, not a transaction side effect.
    return updated;
  }
  async increaseStock(
    productId: string,
    quantity: number,
    transaction: Movement,
    session?: ClientSession,
  ) {
    return this.apply(productId, quantity, transaction, "IN", session);
  }
  async decreaseStock(
    productId: string,
    quantity: number,
    transaction: Movement,
    session?: ClientSession,
  ) {
    return this.apply(productId, quantity, transaction, "OUT", session);
  }
  async getCurrentStock(
    productId: string,
    businessId?: string,
    session?: ClientSession,
  ) {
    if (
      !businessId ||
      !Types.ObjectId.isValid(businessId) ||
      !Types.ObjectId.isValid(productId)
    )
      throw new Error("Verified inventory business required.");
    const query = Product.findOne({
      _id: productId,
      businessId,
      isDeleted: false,
      isActive: true,
    });
    if (session) query.session(session);
    const product = await query.exec();
    if (!product) throw new Error("Product not found in this business.");
    return product.stock;
  }
  async validateStock(
    productId: string,
    quantity: number,
    businessId?: string,
    session?: ClientSession,
  ) {
    if (!Number.isFinite(quantity) || quantity <= 0)
      throw new Error("Invalid stock quantity.");
    const stock = await this.getCurrentStock(productId, businessId, session);
    if (stock < quantity) throw new Error("Insufficient stock.");
    return true;
  }
}
export default new InventoryService();
