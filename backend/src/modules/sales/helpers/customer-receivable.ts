import { Types, type ClientSession } from "mongoose";
import Customer from "../../customer/models/customer.model.js";
import { toCents } from "./sales-money.js";
// Transitional compatibility with the existing customer-payment module, which
// currently treats openingBalance as running receivable. Do not reinterpret it.
export async function requireSaleCustomer(
  customerId: string,
  businessId: string,
  session: ClientSession,
  active = true,
) {
  if (
    !session.inTransaction() ||
    !Types.ObjectId.isValid(customerId) ||
    !Types.ObjectId.isValid(businessId)
  )
    throw new Error("Verified customer transaction required.");
  const filter = {
    _id: new Types.ObjectId(customerId),
    businessId: new Types.ObjectId(businessId),
    ...(active ? { isActive: true } : {}),
  };
  // The legacy schema does not yet declare businessId. The native collection
  // query enforces exact persisted ownership without any Mongoose schema stripping.
  const customer = await Customer.collection.findOne(filter, { session });
  if (!customer)
    throw new Error(
      "Customer not found in this business. Customer ownership must be migrated first.",
    );
  return customer;
}
export async function adjustSaleReceivable(
  customerId: string,
  businessId: string,
  deltaCents: number,
  session: ClientSession,
  active = true,
) {
  if (!Number.isSafeInteger(deltaCents))
    throw new Error("Invalid customer balance adjustment.");
  const customer = await requireSaleCustomer(
    customerId,
    businessId,
    session,
    active,
  );
  if (typeof customer.openingBalance !== "number")
    throw new Error("Customer balance requires reconciliation.");
  const current = toCents(customer.openingBalance),
    next = current + deltaCents;
  if (!Number.isSafeInteger(next) || next < 0)
    throw new Error("Customer balance would become invalid.");
  const result = await Customer.collection.updateOne(
    {
      _id: customer._id,
      businessId: new Types.ObjectId(businessId),
      openingBalance: customer.openingBalance,
      ...(active ? { isActive: true } : {}),
    },
    { $set: { openingBalance: next / 100, updatedAt: new Date() } },
    { session },
  );
  if (result.matchedCount !== 1)
    throw new Error("Customer balance changed during transaction.");
}
