import {
  PdfService,
  type PdfBusinessContext,
  type PdfOptions,
} from "../../../common/pdf/index.js";

/* -------------------------------------------------------------------------- */
/* TYPES                                                                      */
/* -------------------------------------------------------------------------- */

interface SupplierReportRow {
  name: string;

  mobile: string;

  totalPurchases: number;

  purchaseAmount: number;
  balance: number;
}

interface SupplierReportOptions {
  business: PdfBusinessContext;

  generatedBy: string;

  dateRange: string;

  rows: SupplierReportRow[];
}

/* -------------------------------------------------------------------------- */
/* REPORT                                                                     */
/* -------------------------------------------------------------------------- */

export async function generateSupplierReport({
  business,
  generatedBy,
  dateRange,
  rows,
}: SupplierReportOptions): Promise<Buffer> {
  const purchaseAmount = rows.reduce(
    (sum, item) => sum + Number(item.purchaseAmount ?? 0),
    0,
  );

  const currentDue = rows.reduce((sum, row) => sum + row.balance, 0);

  const options: PdfOptions = {
    title: "Supplier Report",

    company: business,

    generatedBy,

    dateRange,

    columns: [
      {
        title: "Supplier",
        key: "name",
        width: 135,
      },

      {
        title: "Mobile",
        key: "mobile",
        width: 100,
      },

      {
        title: "Purchases",
        key: "totalPurchases",
        width: 75,
        align: "right",
      },

      {
        title: "Amount",
        key: "purchaseAmount",
        width: 100,
        align: "right",
      },
      { title: "Current Due", key: "balance", width: 100, align: "right" },
    ],

    rows: rows.map((item) => ({
      name: item.name,

      mobile: item.mobile,

      totalPurchases: Number(item.totalPurchases ?? 0),

      purchaseAmount: `Rs. ${Number(item.purchaseAmount ?? 0).toFixed(2)}`,
      balance: `Rs. ${item.balance.toFixed(2)}`,
    })),

    summary: [
      {
        label: "Suppliers",
        value: rows.length,
      },

      {
        label: "Purchase Amount",
        value: `Rs. ${purchaseAmount.toFixed(2)}`,
        highlight: true,
      },
      {
        label: "Current Payable (All Dates)",
        value: `Rs. ${currentDue.toFixed(2)}`,
      },
    ],
  };

  return PdfService.generate(options);
}
