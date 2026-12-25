import mongoose, { Types, type ClientSession } from "mongoose";
import CustomerRepository from "../repositories/customer.repository.js";
import CustomerPaymentRepository from "../repositories/customer-payment.repository.js";
import Sale from "../../sales/models/sales.model.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import {
  assertCustomerWorkspace,
  customerScope,
} from "../utils/customer-workspace.js";
import { customerCents, customerMoney } from "../utils/customer-money.js";
import { createCustomerPaymentSchema } from "../validators/customer-payment.validator.js";

class CustomerPaymentService {
  async create(data: unknown, workspace: BusinessWorkspace) {
    const session = await mongoose.startSession();
    try {
      return await session.withTransaction(
        () => this.createForSync(data, workspace, session),
        {
          readPreference: "primary",
          readConcern: { level: "snapshot" },
          writeConcern: { w: "majority" },
        },
      );
    } finally {
      await session.endSession();
    }
  }

  async createForSync(
    data: unknown,
    workspace: BusinessWorkspace,
    session: ClientSession,
    occurredAt?: Date,
  ) {
    if (!session.inTransaction())
      throw new Error("Active customer payment transaction required.");
    const { businessId, userId } = assertCustomerWorkspace(workspace);
    const input = createCustomerPaymentSchema.parse(data);
    const amountCents = customerCents(input.amount);
    const customer = await CustomerRepository.findById(
      input.customerId,
      businessId,
      session,
    );
    if (!customer) throw new Error("Customer not found.");
    if (!customer.isActive) throw new Error("Customer is inactive.");

    const currentCents = customerCents(customer.openingBalance);
    if (currentCents <= 0) throw new Error("Customer has no outstanding due.");
    if (amountCents > currentCents) {
      throw new Error(
        `Payment amount cannot exceed outstanding due of ₹${currentCents / 100}.`,
      );
    }
    const remainingDue = (currentCents - amountCents) / 100;

    // A reference identifies the customer's related invoice. It does NOT
    // allocate this account-level collection to an individual sale.
    let referenceSale: Types.ObjectId | null = null;
    let referenceInvoice = "";
    if (input.referenceSale || input.referenceInvoice) {
      const sale = await Sale.findOne({
        ...customerScope(businessId),
        customer: new Types.ObjectId(input.customerId),
        isActive: true,
        ...(input.referenceSale
          ? { _id: input.referenceSale }
          : { invoiceNo: input.referenceInvoice!.toUpperCase() }),
      })
        .select("_id invoiceNo")
        .session(session)
        .lean()
        .exec();
      if (!sale)
        throw new Error(
          "Reference sale not found in this customer's business.",
        );
      if (
        input.referenceInvoice &&
        input.referenceInvoice.toUpperCase() !==
          String(sale.invoiceNo ?? "").toUpperCase()
      ) {
        throw new Error("Reference invoice does not match the selected sale.");
      }
      referenceSale = new Types.ObjectId(String(sale._id));
      referenceInvoice = String(sale.invoiceNo ?? "");
    }

    await CustomerRepository.setBalanceInTransaction(
      input.customerId,
      businessId,
      customer.openingBalance,
      remainingDue,
      userId,
      session,
    );
    const payment = await CustomerPaymentRepository.create(
      {
        customer: new Types.ObjectId(input.customerId),
        amount: input.amount,
        paymentMethod: input.paymentMethod,
        type: "DUE_COLLECTION",
        referenceSale,
        referenceInvoice,
        notes: input.notes ?? "",
        createdBy: new Types.ObjectId(userId),
        ...(occurredAt ? { createdAt: occurredAt } : {}),
      },
      businessId,
      session,
    );
    return {
      payment,
      previousDue: currentCents / 100,
      collectedAmount: input.amount,
      remainingDue,
    };
  }

  async getCustomerPayments(customerId: string, workspace: BusinessWorkspace) {
    const { businessId } = assertCustomerWorkspace(workspace);
    const customer = await CustomerRepository.findById(customerId, businessId);
    if (!customer) throw new Error("Customer not found.");
    return CustomerPaymentRepository.findByCustomer(customerId, businessId);
  }

  async getCustomerDue(customerId: string, workspace: BusinessWorkspace) {
    const { businessId } = assertCustomerWorkspace(workspace);
    // A snapshot keeps the returned running balance and history total from
    // observing different commits during concurrent payments.
    const session = await mongoose.startSession();
    try {
      return await session.withTransaction(
        async () => {
          const customer = await CustomerRepository.findById(
            customerId,
            businessId,
            session,
          );
          if (!customer) throw new Error("Customer not found.");
          const currentDue = customerMoney(customer.openingBalance);
          const totalCollected = customerMoney(
            await CustomerPaymentRepository.getTotalCollected(
              customerId,
              businessId,
              session,
            ),
          );
          // openingBalance is the legacy running receivable, not the original
          // opening ledger amount. Never subtract totalCollected again.
          return {
            openingBalance: currentDue,
            currentDue,
            totalCollected,
            remainingDue: currentDue,
          };
        },
        { readPreference: "primary", readConcern: { level: "snapshot" } },
      );
    } finally {
      await session.endSession();
    }
  }
}
export default new CustomerPaymentService();
