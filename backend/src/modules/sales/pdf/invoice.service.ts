import { PdfService, type PdfOptions } from "../../../common/pdf/index.js";
import SalesRepository from "../repositories/sales.repository.js";
import Settings from "../../settings/models/settings.model.js";
import { settingsScopeForBusiness } from "../../settings/helpers/settings-scope.js";
import Business from "../../business/models/business.model.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
function str(value: unknown) {
  return typeof value === "string" ? value : "";
}
class InvoiceService {
  async generatePdf(saleId: string, workspace?: BusinessWorkspace) {
    if (!workspace?.businessId || !workspace.ownerId)
      throw new Error("Verified invoice business workspace required.");
    const sale = await SalesRepository.findInvoiceById(
      saleId,
      workspace.businessId,
    );
    if (!sale) throw new Error("Sale not found.");
    const business = await Business.findOne({
      _id: workspace.businessId,
      owner: workspace.ownerId,
      isActive: true,
    })
      .lean()
      .exec();
    if (!business) throw new Error("Business not found.");
    const settings = await Settings.findOne(await settingsScopeForBusiness(workspace.businessId, workspace.ownerId))
      .lean()
      .exec();
    if (!settings) throw new Error("Business settings not found.");
    const profile = (settings.business ?? {}) as unknown as Record<
      string,
      unknown
    >;
    const record = business as unknown as Record<string, unknown>;
    const name =
      str(profile.name) || str(profile.businessName) || str(record.name);
    if (!name) throw new Error("Business name not configured.");
    const rupee = (value: number) => `INR ${value.toFixed(2)}`;
    const options: PdfOptions = {
      title: "TAX INVOICE",
      company: {
        businessId: workspace.businessId,
        name,
        address: str(profile.address),
        phone: str(profile.phone) || str(profile.mobile),
        email: str(profile.email),
        gstNo: str(profile.gstNo) || str(profile.gstin),
      },
      customer: sale.customer
        ? {
            name: sale.customer.name,
            mobile: sale.customer.mobile,
            address: sale.customer.address,
            gstNo: sale.customer.gstNo,
          }
        : undefined,
      columns: [
        { title: "#", key: "sl", width: 30 },
        { title: "Product", key: "name", width: 180 },
        { title: "Qty", key: "qty", width: 50, align: "right" },
        { title: "Rate", key: "rate", width: 80, align: "right" },
        { title: "GST", key: "gst", width: 60, align: "right" },
        { title: "Total", key: "total", width: 90, align: "right" },
      ],
      rows: sale.items.map((item, index) => ({
        sl: index + 1,
        name: item.productName,
        qty: item.quantity,
        rate: item.sellingPrice.toFixed(2),
        gst: `${item.tax}%`,
        total: item.total.toFixed(2),
      })),
      summary: [
        { label: "Subtotal", value: rupee(sale.subtotal) },
        { label: "Discount", value: rupee(sale.discount) },
        { label: "Tax", value: rupee(sale.taxAmount) },
        { label: "Grand Total", value: rupee(sale.grandTotal) },
        { label: "Paid", value: rupee(sale.paidAmount) },
        { label: "Due", value: rupee(sale.dueAmount) },
      ],
      notes: [
        `Invoice: ${sale.invoiceNo}`,
        `Sale: ${sale.saleNo}`,
        sale.notes ?? "",
      ]
        .filter(Boolean)
        .join(" | "),
    };
    return PdfService.generate(options);
  }
}
export default new InvoiceService();
