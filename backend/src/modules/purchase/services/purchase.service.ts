import { ApiError } from "../../../common/errors/ApiErrors.js";
import { verifyExcelWorkspace } from "../../import-export/helpers/verify-excel-workspace.js";
import { isExcelMoney } from "../../../common/excel/utils/excel-money.js";
import SettingsRepository from "../../settings/repositories/settings.repository.js";
import mongoose, { Types, type ClientSession } from "mongoose";
import PurchaseRepository, {
  type PurchaseQueryOptions,
} from "../repositories/purchase.repository.js";
import Product from "../../product/models/product.model.js";
import Settings from "../../settings/models/settings.model.js";
import { settingsScopeForBusiness } from "../../settings/helpers/settings-scope.js";
import SupplierRepository from "../../supplier/repositories/supplier.repository.js";
import SupplierPaymentRepository from "../../supplier/repositories/supplier-payment.repository.js";
import SupplierPayment from "../../supplier/models/supplier-payment.model.js";
import InventoryService from "../../inventory/index.js";
import NotificationEngine from "../../notification/engines/notification.engine.js";
import {
  createPurchaseSchema,
  updatePurchaseSchema,
  type CreatePurchaseInput,
} from "../validators/purchase.validator.js";
import { generateSequenceCode } from "../../../common/utils/generate-code.js";
import type {
  IPurchase,
  IPurchaseItem,
  PurchaseStatus,
} from "../interfaces/purchase.interface.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";

type ImportSnapshot = {
  purchaseNo: string;
  invoiceNo: string;
  subtotal: number;
  taxAmount: number;
  discount: number;
  transportCharge: number;
  grandTotal: number;
  paidAmount: number;
  dueAmount: number;
  paymentStatus: PurchaseStatus;
};
type Totals = {
  items: IPurchaseItem[];
  subtotal: number;
  discount: number;
  taxAmount: number;
  transportCharge: number;
  grandTotal: number;
};
const objectId = (value: string) => new Types.ObjectId(value);
const statusFor = (paid: number, due: number): PurchaseStatus =>
  due === 0 ? "PAID" : paid === 0 ? "DUE" : "PARTIAL";
function cents(value: number) {
  const result = Math.round((value + Number.EPSILON) * 100);
  if (!Number.isFinite(value) || value < 0 || !Number.isSafeInteger(result))
    throw new Error("Invalid financial amount.");
  return result;
}
function money(value: number) {
  return cents(value) / 100;
}
function verified(workspace: BusinessWorkspace) {
  if (
    !workspace ||
    !Types.ObjectId.isValid(workspace.businessId) ||
    !Types.ObjectId.isValid(workspace.userId) ||
    !Types.ObjectId.isValid(workspace.ownerId)
  )
    throw new Error("Verified purchase workspace required.");
  return workspace;
}
function supplierId(value: IPurchase["supplier"]): string {
  const id =
    value instanceof Types.ObjectId ? value.toHexString() : String(value._id);
  if (!Types.ObjectId.isValid(id))
    throw new Error("Invalid purchase supplier.");
  return id;
}
function quantities(items: IPurchaseItem[]) {
  const map = new Map<string, number>();
  for (const item of items) {
    const id = item.product.toString();
    map.set(id, (map.get(id) ?? 0) + item.quantity);
  }
  return map;
}
function sameItems(
  existing: IPurchaseItem[],
  next: CreatePurchaseInput["items"],
) {
  return (
    existing.length === next.length &&
    existing.every((item, i) => {
      const row = next[i];
      return (
        row &&
        String(item.product) === row.product.toLowerCase() &&
        item.quantity === row.quantity &&
        item.purchasePrice === row.purchasePrice &&
        item.sellingPrice === row.sellingPrice &&
        item.discount === row.discount
      );
    })
  );
}
function assertDates(purchaseDate: Date, dueDate?: Date) {
  if (dueDate && dueDate < purchaseDate)
    throw new Error("Due date cannot precede purchase date.");
}
function duplicateKey(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === 11000
  );
}

class PurchaseService {
  private async transaction<T>(
    work: (session: ClientSession) => Promise<T>,
  ): Promise<T> {
    const session = await mongoose.startSession();
    try {
      const result = await session.withTransaction(() => work(session), {
        readConcern: { level: "snapshot" },
        writeConcern: { w: "majority" },
        readPreference: "primary",
      });
      if (result === undefined)
        throw new Error("Purchase transaction returned no result.");
      return result;
    } finally {
      await session.endSession();
    }
  }
  private async settings(
    workspace: BusinessWorkspace,
    session?: ClientSession,
  ) {
    const query = Settings.findOne(
      await settingsScopeForBusiness(
        workspace.businessId,
        workspace.ownerId,
        session,
      ),
    );
    if (session) query.session(session);
    const settings = await query.exec();
    if (!settings) throw new Error("Settings not found for this business.");
    return settings;
  }
  async assertExcelAllowed(
    workspace: BusinessWorkspace,
    operation: "import" | "export",
  ) {
    await verifyExcelWorkspace(workspace, "PURCHASES");
    const { businessId, ownerId } = verified(workspace);
    const settings = await SettingsRepository.findProductSettingsByBusinessId(
      businessId,
      ownerId,
    );
    const allowed =
      operation === "import"
        ? settings?.dataManagement?.allowImport
        : settings?.dataManagement?.allowExport;
    if (allowed !== true)
      throw new ApiError(
        403,
        `Purchase Excel ${operation} is disabled for this business.`,
      );
  }
  private async calculate(
    data: Pick<CreatePurchaseInput, "items" | "transportCharge">,
    workspace: BusinessWorkspace,
    session: ClientSession,
  ): Promise<Totals> {
    const settings = await this.settings(workspace, session);
    const gstEnabled = settings.tax?.enabled ?? false;
    const defaultGST = Number(settings.tax?.defaultGST ?? 0);
    let subtotal = 0,
      discount = 0,
      taxAmount = 0;
    const items: IPurchaseItem[] = [];
    for (const item of data.items) {
      const product = await Product.findOne({
        _id: item.product,
        businessId: workspace.businessId,
        isDeleted: false,
        isActive: true,
      })
        .session(session)
        .exec();
      if (!product)
        throw new Error("Active purchase product not found in this business.");
      const gstRate = gstEnabled
        ? product.tax > 0
          ? product.tax
          : defaultGST
        : 0;
      if (!Number.isFinite(gstRate) || gstRate < 0 || gstRate > 100)
        throw new Error("Invalid product GST rate.");
      const gross = cents(item.quantity * item.purchasePrice);
      const reduction = Math.round((gross * item.discount) / 100);
      const taxable = gross - reduction;
      const tax = Math.round((taxable * gstRate) / 100);
      const total = taxable + tax;
      if (![gross, reduction, tax, total].every(Number.isSafeInteger))
        throw new Error("Purchase amount is too large.");
      subtotal += gross;
      discount += reduction;
      taxAmount += tax;
      items.push({
        product: objectId(item.product),
        quantity: item.quantity,
        purchasePrice: item.purchasePrice,
        sellingPrice: item.sellingPrice,
        discount: item.discount,
        gstRate,
        tax: tax / 100,
        subtotal: gross / 100,
        total: total / 100,
      });
    }
    const transport = cents(data.transportCharge);
    const grand = subtotal - discount + taxAmount + transport;
    if (
      ![subtotal, discount, taxAmount, grand].every(Number.isSafeInteger) ||
      grand < 0
    )
      throw new Error("Invalid purchase total.");
    return {
      items,
      subtotal: subtotal / 100,
      discount: discount / 100,
      taxAmount: taxAmount / 100,
      transportCharge: transport / 100,
      grandTotal: grand / 100,
    };
  }
  private async stockDelta(
    before: IPurchaseItem[],
    after: IPurchaseItem[],
    purchase: IPurchase,
    workspace: BusinessWorkspace,
    session: ClientSession,
    kind: "CREATE" | "EDIT" | "VOID",
  ) {
    const previous = quantities(before),
      next = quantities(after);
    const ids = [...new Set([...previous.keys(), ...next.keys()])].sort();
    for (const id of ids) {
      const delta = (next.get(id) ?? 0) - (previous.get(id) ?? 0);
      if (Math.abs(delta) < 1e-9) continue;
      const common = {
        businessId: workspace.businessId,
        createdBy: workspace.userId,
        referenceId: String(purchase._id),
        referenceNo: purchase.purchaseNo,
        notes: `Purchase ${kind.toLowerCase()}`,
      };
      if (delta > 0)
        await InventoryService.increaseStock(
          id,
          delta,
          { ...common, type: kind === "CREATE" ? "PURCHASE" : "ADJUSTMENT" },
          session,
        );
      else
        await InventoryService.decreaseStock(
          id,
          -delta,
          {
            ...common,
            type: kind === "VOID" ? "PURCHASE_RETURN" : "ADJUSTMENT",
          },
          session,
        );
    }
  }
  private async populatedAfterCommit(
    purchase: IPurchase,
    workspace: BusinessWorkspace,
  ) {
    try {
      return (
        (await PurchaseRepository.findById(
          String(purchase._id),
          workspace.businessId,
        )) ?? purchase
      );
    } catch (error) {
      console.error("Purchase committed but post-commit lookup failed:", error);
      return purchase;
    }
  }
  private async postPurchase(
    validated: CreatePurchaseInput,
    workspace: BusinessWorkspace,
    session: ClientSession,
    imported?: ImportSnapshot,
    expected?: {
      subtotal: number;
      taxAmount: number;
      discount: number;
      grandTotal: number;
    },
  ) {
    if (!session.inTransaction())
      throw new Error("Active purchase transaction required.");
    const { businessId, userId } = verified(workspace);
    assertDates(validated.purchaseDate, validated.dueDate);
    const supplier = validated.supplier.toLowerCase();
    const entered = cents(validated.paidAmount);
    if (entered > 0 && validated.paymentMethod === "CREDIT")
      throw new Error("CREDIT cannot be used to settle a positive payment.");
    await SupplierRepository.lockPaymentLedger(supplier, businessId, session);
    const balance = await SupplierRepository.getBalance(
      supplier,
      businessId,
      session,
    );
    const totals = await this.calculate(validated, workspace, session);
    if (expected) {
      for (const field of [
        "subtotal",
        "taxAmount",
        "discount",
        "grandTotal",
      ] as const) {
        if (cents(totals[field]) !== cents(expected[field]))
          throw new ApiError(
            409,
            "Purchase totals changed; reconcile the offline purchase.",
          );
      }
      if (entered > cents(totals.grandTotal))
        throw new ApiError(
          409,
          "Sync previous supplier dues as a separate payment.",
        );
    }
    const grand = cents(totals.grandTotal),
      previousDue = cents(balance.currentDue);
    if (
      entered > grand + previousDue ||
      !Number.isSafeInteger(grand + previousDue)
    )
      throw new Error(
        "Payment exceeds purchase and supplier outstanding amount.",
      );
    const paid = Math.min(entered, grand),
      previousPayment = entered - paid,
      due = grand - paid;
    const paymentStatus = statusFor(paid, due);
    const settings = await this.settings(workspace, session);
    const prefix = settings.numbering?.purchase;
    if (typeof prefix !== "string" || !prefix.trim())
      throw new Error("Purchase numbering prefix not configured.");
    let purchaseNo: string, invoiceNo: string;
    if (imported) {
      purchaseNo = imported.purchaseNo.trim().toUpperCase();
      invoiceNo = imported.invoiceNo.trim().toUpperCase();
      if (
        !purchaseNo ||
        !invoiceNo ||
        purchaseNo.length > 80 ||
        invoiceNo.length > 80
      )
        throw new Error("Invalid imported purchase/invoice number.");
      if (previousPayment !== 0)
        throw new Error(
          "Operational import cannot allocate previous due payments.",
        );
      const actual = {
        subtotal: totals.subtotal,
        taxAmount: totals.taxAmount,
        discount: totals.discount,
        transportCharge: totals.transportCharge,
        grandTotal: totals.grandTotal,
        paidAmount: paid / 100,
        dueAmount: due / 100,
      };
      for (const field of Object.keys(actual) as (keyof typeof actual)[]) {
        if (cents(actual[field]) !== cents(imported[field]))
          throw new Error(`Imported ${field} differs from recalculated total.`);
      }
      if (paymentStatus !== imported.paymentStatus)
        throw new Error(
          "Imported payment status differs from recalculated status.",
        );
    } else {
      const purchaseCodes = await PurchaseRepository.getPurchaseCodes(
        businessId,
        session,
      );
      const invoiceCodes = await PurchaseRepository.getInvoiceCodes(
        businessId,
        session,
      );
      purchaseNo = generateSequenceCode(
        purchaseCodes.map((row) => row.purchaseNo).filter(Boolean),
        prefix,
      );
      // Retain purchase-specific invoice numbering; the sales invoice counter is separate.
      invoiceNo = generateSequenceCode(
        invoiceCodes.map((row) => row.invoiceNo).filter(Boolean),
        "INV",
      );
    }
    const created = await PurchaseRepository.create(
      {
        purchaseNo,
        invoiceNo,
        supplier: objectId(supplier),
        purchaseDate: validated.purchaseDate,
        ...(validated.dueDate ? { dueDate: validated.dueDate } : {}),
        ...totals,
        paidAmount: paid / 100,
        dueAmount: due / 100,
        paymentMethod: validated.paymentMethod,
        paymentStatus,
        notes: validated.notes ?? "",
        createdBy: objectId(userId),
      },
      businessId,
      session,
    );
    if (previousPayment > 0) {
      await SupplierPaymentRepository.create(
        {
          supplier: objectId(supplier),
          amount: previousPayment / 100,
          paymentMethod: validated.paymentMethod,
          paymentType: "PREVIOUS_DUE",
          paymentDate: validated.purchaseDate,
          referencePurchase: created._id,
          notes: `Previous supplier due payment against ${created.purchaseNo}`,
          createdBy: objectId(userId),
        },
        businessId,
        session,
      );
    }
    await this.stockDelta(
      [],
      created.items,
      created,
      workspace,
      session,
      "CREATE",
    );
    return created;
  }

  // Called only by the sync coordinator, which owns the receipt transaction.
  async createForSync(
    data: unknown,
    workspace: BusinessWorkspace,
    session: ClientSession,
    expected: {
      subtotal: number;
      taxAmount: number;
      discount: number;
      grandTotal: number;
    },
  ) {
    return this.postPurchase(
      createPurchaseSchema.parse(data),
      workspace,
      session,
      undefined,
      expected,
    );
  }

  private async createInternal(
    data: unknown,
    workspace: BusinessWorkspace,
    imported?: ImportSnapshot,
  ) {
    const { businessId, userId } = verified(workspace);
    const validated = createPurchaseSchema.parse(data);
    let committed: IPurchase | undefined;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        committed = await this.transaction((session) =>
          this.postPurchase(validated, workspace, session, imported),
        );
        break;
      } catch (error) {
        if (imported || !duplicateKey(error) || attempt === 4) throw error;
      }
    }
    if (!committed) throw new Error("Purchase transaction failed.");
    const purchase = await this.populatedAfterCommit(committed, workspace);
    if (!imported) {
      const name =
        purchase.supplier &&
        typeof purchase.supplier === "object" &&
        "name" in purchase.supplier
          ? purchase.supplier.name
          : "Supplier";
      queueMicrotask(() => {
        void NotificationEngine.purchaseCreated({
          businessId,
          userId,
          purchaseId: String(purchase._id),
          purchaseNo: purchase.purchaseNo,
          supplier: name,
          total: purchase.grandTotal,
        }).catch((error) =>
          console.error("Purchase notification failed:", error),
        );
      });
    }
    return purchase;
  }
  async create(data: unknown, workspace: BusinessWorkspace) {
    return this.createInternal(data, workspace);
  }
  async createImported(
    data: unknown,
    workspace: BusinessWorkspace,
    snapshot: ImportSnapshot,
  ) {
    await this.assertExcelAllowed(workspace, "import");
    if (
      !snapshot ||
      ![
        snapshot.subtotal,
        snapshot.taxAmount,
        snapshot.discount,
        snapshot.transportCharge,
        snapshot.grandTotal,
        snapshot.paidAmount,
        snapshot.dueAmount,
      ].every(isExcelMoney)
    ) {
      throw new ApiError(400, "Invalid imported purchase monetary snapshot.");
    }
    // The snapshot must be in paise before the normal transaction compares it
    // to its own recalculated totals. Do not round externally supplied errors.
    const input = createPurchaseSchema.parse(data);
    if (
      ![
        input.transportCharge,
        input.paidAmount,
        ...input.items.flatMap((item) => [
          item.purchasePrice,
          item.sellingPrice,
        ]),
      ].every(isExcelMoney)
    ) {
      throw new ApiError(
        400,
        "Imported purchase prices must use valid monetary amounts.",
      );
    }
    return this.createInternal(input, workspace, snapshot);
  }
  async getAll(options: PurchaseQueryOptions, workspace: BusinessWorkspace) {
    return PurchaseRepository.findAll(options, verified(workspace).businessId);
  }
  async getById(id: string, workspace: BusinessWorkspace) {
    const purchase = await PurchaseRepository.findById(
      id,
      verified(workspace).businessId,
    );
    if (!purchase) throw new Error("Purchase not found.");
    return purchase;
  }
  private async relatedPayments(
    id: string,
    businessId: string,
    session: ClientSession,
  ) {
    return Boolean(
      await SupplierPayment.exists({
        businessId,
        referencePurchase: id,
        isActive: true,
      }).session(session),
    );
  }
  async update(id: string, data: unknown, workspace: BusinessWorkspace) {
    const { businessId, userId } = verified(workspace);
    const validated = updatePurchaseSchema.parse(data);
    const committed = await this.transaction(async (session) => {
      const existing = await PurchaseRepository.findRawById(
        id,
        businessId,
        session,
      );
      if (!existing || !existing.isActive)
        throw new Error("Active purchase not found.");
      const oldSupplier = supplierId(existing.supplier),
        newSupplier = validated.supplier?.toLowerCase() ?? oldSupplier;
      // Lock both ledgers in stable order before checking balances or modifying stock.
      for (const supplier of [...new Set([oldSupplier, newSupplier])].sort())
        await SupplierRepository.lockPaymentLedger(
          supplier,
          businessId,
          session,
          supplier === newSupplier && newSupplier !== oldSupplier,
        );
      if (validated.isActive !== undefined && validated.isActive !== true)
        throw new Error(
          "Use the purchase void/delete operation to deactivate a purchase.",
        );
      if (
        validated.paidAmount !== undefined &&
        cents(validated.paidAmount) !== cents(existing.paidAmount)
      )
        throw new Error(
          "Use supplier payments to change a purchase's paid balance.",
        );
      const changedItems =
        validated.items !== undefined &&
        !sameItems(existing.items, validated.items);
      const changedTransport =
        validated.transportCharge !== undefined &&
        cents(validated.transportCharge) !== cents(existing.transportCharge);
      const changedSupplier = newSupplier !== oldSupplier;
      const changedMethod =
        validated.paymentMethod !== undefined &&
        validated.paymentMethod !== existing.paymentMethod;
      const changedDate =
        validated.purchaseDate !== undefined &&
        validated.purchaseDate.getTime() !== existing.purchaseDate.getTime();
      const economicChange =
        changedItems ||
        changedTransport ||
        changedSupplier ||
        changedMethod ||
        changedDate;
      if (
        economicChange &&
        (cents(existing.paidAmount) > 0 ||
          (await this.relatedPayments(id, businessId, session)))
      )
        throw new Error(
          "Paid or payment-linked purchases cannot change supplier, items, amounts, method or purchase date. Use payment reconciliation; notes and due date can still be edited.",
        );
      const nextDate = validated.purchaseDate ?? existing.purchaseDate;
      const nextDueDate = validated.dueDate ?? existing.dueDate;
      assertDates(nextDate, nextDueDate);
      const changes: Partial<IPurchase> = { updatedBy: objectId(userId) };
      if (validated.notes !== undefined) changes.notes = validated.notes;
      if (validated.dueDate !== undefined) changes.dueDate = validated.dueDate;
      if (changedDate) changes.purchaseDate = nextDate;
      if (changedMethod && validated.paymentMethod !== undefined)
        changes.paymentMethod = validated.paymentMethod;
      if (changedSupplier) changes.supplier = objectId(newSupplier);
      if (changedItems || changedTransport) {
        const transport = validated.transportCharge ?? existing.transportCharge;
        let totals: Totals;
        if (changedItems)
          totals = await this.calculate(
            { items: validated.items!, transportCharge: transport },
            workspace,
            session,
          );
        else
          totals = {
            items: existing.items,
            subtotal: existing.subtotal,
            taxAmount: existing.taxAmount,
            discount: existing.discount,
            transportCharge: money(transport),
            grandTotal: money(
              existing.subtotal -
                existing.discount +
                existing.taxAmount +
                money(transport),
            ),
          };
        const grand = cents(totals.grandTotal),
          paid = cents(existing.paidAmount);
        if (paid > grand)
          throw new Error("Edited purchase total is below paid amount.");
        const due = grand - paid;
        Object.assign(changes, {
          ...totals,
          paidAmount: paid / 100,
          dueAmount: due / 100,
          paymentStatus: statusFor(paid, due),
        });
      }
      const oldDue = cents(existing.dueAmount),
        newDue = cents(changes.dueAmount ?? existing.dueAmount);
      const reduction = changedSupplier ? oldDue : Math.max(0, oldDue - newDue);
      if (reduction > 0) {
        const balance = await SupplierRepository.getBalance(
          oldSupplier,
          businessId,
          session,
        );
        if (reduction > cents(balance.currentDue))
          throw new Error(
            "Purchase change would overpay the supplier. Reconcile previous payments first.",
          );
      }
      if (changedItems)
        await this.stockDelta(
          existing.items,
          changes.items!,
          existing,
          workspace,
          session,
          "EDIT",
        );
      const updated = await PurchaseRepository.update(
        id,
        changes,
        businessId,
        session,
      );
      if (!updated) throw new Error("Purchase update failed.");
      return updated;
    });
    return this.populatedAfterCommit(committed, workspace);
  }
  async delete(id: string, workspace: BusinessWorkspace) {
    const { businessId, userId } = verified(workspace);
    return this.transaction(async (session) => {
      const purchase = await PurchaseRepository.findRawById(
        id,
        businessId,
        session,
      );
      if (!purchase || !purchase.isActive)
        throw new Error("Active purchase not found.");
      const supplier = supplierId(purchase.supplier);
      await SupplierRepository.lockPaymentLedger(
        supplier,
        businessId,
        session,
        false,
      );
      if (
        cents(purchase.paidAmount) > 0 ||
        (await this.relatedPayments(id, businessId, session))
      )
        throw new Error(
          "Paid or payment-linked purchase requires refund/payment reconciliation before voiding.",
        );
      const balance = await SupplierRepository.getBalance(
        supplier,
        businessId,
        session,
      );
      if (cents(purchase.dueAmount) > cents(balance.currentDue))
        throw new Error(
          "Voiding this purchase would overpay the supplier. Reconcile previous payments first.",
        );
      await this.stockDelta(
        purchase.items,
        [],
        purchase,
        workspace,
        session,
        "VOID",
      );
      const deleted = await PurchaseRepository.delete(
        id,
        businessId,
        session,
        userId,
      );
      if (!deleted) throw new Error("Purchase void failed.");
      return deleted;
    });
  }
  async exportExcel(workspace: BusinessWorkspace) {
    await this.assertExcelAllowed(workspace, "export");
    return PurchaseRepository.findAllForBusinessExport(workspace.businessId);
  }
}
export default new PurchaseService();
