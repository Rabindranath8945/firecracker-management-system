import { Types, type ClientSession } from "mongoose";
import CustomerPayment from "../models/customer-payment.model.js";
import type { ICustomerPayment } from "../interfaces/customer-payment.interface.js";
import { customerScope } from "../utils/customer-workspace.js";

type PaymentCreation = Omit<ICustomerPayment, "businessId" | "updatedAt">;
class CustomerPaymentRepository {
  async create(
    data: PaymentCreation,
    businessId: string,
    session: ClientSession,
  ) {
    if (!session.inTransaction())
      throw new Error("Customer payment transaction required.");
    const [payment] = await CustomerPayment.create(
      [{ ...data, ...customerScope(businessId) }],
      { session },
    );
    if (!payment) throw new Error("Unable to record customer payment.");
    return payment;
  }
  async findById(id: string, businessId: string) {
    const scope = customerScope(businessId);
    if (!Types.ObjectId.isValid(id)) return null;
    return CustomerPayment.findOne({ ...scope, _id: id })
      .populate({
        path: "customer",
        match: scope,
        select: "customerCode name mobile",
      })
      .populate({
        path: "referenceSale",
        match: scope,
        select: "saleNo invoiceNo grandTotal",
      });
  }
  async findByCustomer(
    customerId: string,
    businessId: string,
    session?: ClientSession,
  ) {
    const scope = customerScope(businessId);
    if (!Types.ObjectId.isValid(customerId))
      throw new Error("Invalid customer id.");
    return CustomerPayment.find({
      ...scope,
      customer: customerId,
      type: "DUE_COLLECTION",
    })
      .sort({ createdAt: -1, _id: -1 })
      .session(session ?? null);
  }
  async getTotalCollected(
    customerId: string,
    businessId: string,
    session?: ClientSession,
  ): Promise<number> {
    const scope = customerScope(businessId);
    if (!Types.ObjectId.isValid(customerId))
      throw new Error("Invalid customer id.");
    // MongoDB aggregation does not automatically cast string ObjectIds.
    const result = await CustomerPayment.aggregate<{ total: number }>([
      {
        $match: {
          ...scope,
          customer: new Types.ObjectId(customerId),
          type: "DUE_COLLECTION",
        },
      },
      { $group: { _id: null, total: { $sum: "$amount" } } },
    ]).session(session ?? null);
    return result[0]?.total ?? 0;
  }
}
export default new CustomerPaymentRepository();
