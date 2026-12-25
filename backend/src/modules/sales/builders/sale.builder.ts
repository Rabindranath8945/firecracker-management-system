import type { ClientSession } from "mongoose";
import Product from "../../product/models/product.model.js";
import Settings from "../../settings/models/settings.model.js";
import { settingsScopeForBusiness } from "../../settings/helpers/settings-scope.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import { calculateSaleItem } from "../helpers/sale-item-calculator.js";
import { calculateSaleTotals } from "../helpers/sales-calculator.js";
import { buildSaleItemSnapshot } from "../mappers/sale-item.mapper.js";
import type { CreateSaleInput } from "../validators/sales.validator.js";
export async function buildSale(
  items: CreateSaleInput["items"],
  invoiceDiscount: number,
  workspace: BusinessWorkspace,
  session: ClientSession,
) {
  if (!session?.inTransaction() || !workspace?.businessId || !workspace.ownerId)
    throw new Error("Verified sale workspace and transaction required.");
  const settings = await Settings.findOne(await settingsScopeForBusiness(workspace.businessId, workspace.ownerId, session))
    .session(session)
    .exec();
  if (!settings) throw new Error("Settings not found for this business.");
  const gstEnabled = settings.tax?.enabled ?? false,
    defaultGST = Number(settings.tax?.defaultGST ?? 0);
  const quantities = new Map<string, number>();
  for (const item of items) {
    const id = item.product.toLowerCase(),
      qty = (quantities.get(id) ?? 0) + item.quantity;
    if (!Number.isFinite(qty) || qty <= 0)
      throw new Error("Invalid stock quantity.");
    quantities.set(id, qty);
  }
  const saleItems = [];
  for (const [id, quantity] of [...quantities.entries()].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const product = await Product.findOne({
      _id: id,
      businessId: workspace.businessId,
      isActive: true,
      isDeleted: false,
    })
      .session(session)
      .exec();
    if (!product)
      throw new Error("Active sale product not found in this business.");
    if (!Number.isFinite(product.stock) || product.stock < quantity)
      throw new Error(`Insufficient stock for '${product.name}'.`);
    const sellingPrice = product.sellingPrice,
      purchasePrice = product.purchasePrice;
    const tax = gstEnabled ? (product.tax > 0 ? product.tax : defaultGST) : 0;
    const discount = 0;
    const calculation = calculateSaleItem({
      quantity,
      purchasePrice,
      sellingPrice,
      discount,
      tax,
    });
    saleItems.push(
      buildSaleItemSnapshot(
        product,
        { quantity, sellingPrice, discount, tax },
        calculation,
      ),
    );
  }
  const totals = calculateSaleTotals({
    items: saleItems,
    discount: invoiceDiscount,
  });
  return { saleItems, totals };
}
