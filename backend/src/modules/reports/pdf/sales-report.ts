import {
  PdfService,
  type PdfBusinessContext,
  type PdfOptions,
} from "../../../common/pdf/index.js";

/* -------------------------------------------------------------------------- */
/* TYPES                                                                      */
/* -------------------------------------------------------------------------- */

interface SalesReportRow {
  invoiceNo: string;
  customer: string;
  date: string;
  paymentMethod: string;
  total: number;
  paidAmount: number;
  dueAmount: number;
}

interface SalesReportOptions {
  business: PdfBusinessContext;

  generatedBy: string;

  dateRange: string;

  rows: SalesReportRow[];
}

/* -------------------------------------------------------------------------- */
/* REPORT                                                                     */
/* -------------------------------------------------------------------------- */

export async function generateSalesReport({
  business,
  generatedBy,
  dateRange,
  rows,
}: SalesReportOptions): Promise<Buffer> {
  /* ------------------------------------------------------------------------ */
  /* TOTALS                                                                   */
  /* ------------------------------------------------------------------------ */

  const totalSales = rows.reduce(
    (sum, item) => sum + Number(item.total ?? 0),
    0,
  );

  const paid = rows.reduce((sum, row) => sum + row.paidAmount, 0);
  const due = rows.reduce((sum, row) => sum + row.dueAmount, 0);

  /* ------------------------------------------------------------------------ */
  /* PDF OPTIONS                                                              */
  /* ------------------------------------------------------------------------ */

  const options: PdfOptions = {
    title: "Sales Report",

    company: business,

    generatedBy,

    dateRange,

    /* ---------------------------------------------------------------------- */
    /* TABLE                                                                  */
    /* ---------------------------------------------------------------------- */

    columns: [
      {
        title: "Invoice",
        key: "invoiceNo",
        width: 82,
      },

      {
        title: "Customer",
        key: "customer",
        width: 150,
      },

      {
        title: "Date",
        key: "date",
        width: 82,
      },

      {
        title: "Payment",
        key: "paymentMethod",
        width: 85,
      },

      {
        title: "Amount",
        key: "total",
        width: 116,
        align: "right",
      },
    ],

    rows: rows.map((item) => ({
      invoiceNo: item.invoiceNo,

      customer: item.customer,

      date: item.date,

      paymentMethod: item.paymentMethod,

      total: `Rs. ${Number(item.total ?? 0).toFixed(2)}`,
    })),

    /* ---------------------------------------------------------------------- */
    /* SUMMARY                                                                */
    /* ---------------------------------------------------------------------- */

    summary: [
      {
        label: "Billed Sales",
        value: `Rs. ${totalSales.toFixed(2)}`,
        highlight: true,
      },

      {
        label: "Recorded Paid Amount",
        value: `Rs. ${paid.toFixed(2)}`,
      },

      {
        label: "Recorded Invoice Due",
        value: `Rs. ${due.toFixed(2)}`,
      },
    ],
  };

  /* ------------------------------------------------------------------------ */
  /* GENERATE                                                                 */
  /* ------------------------------------------------------------------------ */

  return PdfService.generate(options);
}
