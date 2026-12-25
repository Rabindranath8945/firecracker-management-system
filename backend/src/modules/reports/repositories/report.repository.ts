import Sale from "../../sales/models/sales.model.js";
import Purchase from "../../purchase/models/purchase.model.js";
import Product from "../../product/models/product.model.js";
import Customer from "../../customer/models/customer.model.js";
import Supplier from "../../supplier/models/supplier.model.js";
import SupplierPayment from "../../supplier/models/supplier-payment.model.js";
import Expense from "../../expense/models/expense.model.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import { reportScope } from "../helpers/report-scope.js";
import {
  type ReportRange,
  assertReportRange,
  moneyCents,
  addCents,
  reportMoney,
  customerBalance,
  supplierBalance,
  reportMonth,
  reportMonthLabel,
  saleFinancials,
  gstLine,
} from "../helpers/report-values.js";

interface PeriodGroup {
  _id: unknown;
  count: number;
  amount: number;
  due: number;
}
interface AmountGroup {
  _id: unknown;
  amount: number;
}
interface MonthTotals {
  sales: number;
  tax: number;
  cost: number;
  netSales: number;
  grossProfit: number;
  purchases: number;
  expenses: number;
}
function periodFilter(range: ReportRange) {
  assertReportRange(range);
  return { $gte: range.from, $lt: range.to };
}
const byId = <T extends { _id: unknown }>(rows: T[]) =>
  new Map(rows.map((row) => [String(row._id), row]));

class ReportRepository {
  async getSalesReport(workspace: BusinessWorkspace, range: ReportRange) {
    const scope = await reportScope(workspace);
    return Sale.find({
      ...scope,
      saleDate: periodFilter(range),
      isActive: true,
    })
      .populate({ path: "customer", select: "name", match: scope })
      .sort({ saleDate: -1, createdAt: -1, _id: -1 })
      .exec();
  }
  async getPurchaseReport(workspace: BusinessWorkspace, range: ReportRange) {
    const scope = await reportScope(workspace);
    return Purchase.find({
      ...scope,
      purchaseDate: periodFilter(range),
      isActive: true,
    })
      .populate({ path: "supplier", select: "name", match: scope })
      .sort({ purchaseDate: -1, createdAt: -1, _id: -1 })
      .exec();
  }
  async getStockReport(workspace: BusinessWorkspace) {
    const scope = await reportScope(workspace);
    return Product.find({ ...scope, isActive: true, isDeleted: false })
      .populate({ path: "category", select: "name", match: scope })
      .populate({ path: "subCategory", select: "name", match: scope })
      .sort({ name: 1, _id: 1 })
      .lean()
      .exec();
  }
  async getLowStockReport(workspace: BusinessWorkspace) {
    const scope = await reportScope(workspace);
    return Product.find({
      ...scope,
      isActive: true,
      isDeleted: false,
      $expr: { $lte: ["$stock", "$minimumStock"] },
    })
      .populate({ path: "category", select: "name", match: scope })
      .sort({ stock: 1, name: 1, _id: 1 })
      .lean()
      .exec();
  }
  async getExpenses(workspace: BusinessWorkspace, range: ReportRange) {
    const scope = await reportScope(workspace);
    return Expense.find({
      ...scope,
      expenseDate: periodFilter(range),
      isActive: true,
    })
      .sort({ expenseDate: -1, createdAt: -1, _id: -1 })
      .lean()
      .exec();
  }

  async getCustomerReport(workspace: BusinessWorkspace, range: ReportRange) {
    const scope = await reportScope(workspace);
    const dates = periodFilter(range);
    const [customers, sales] = await Promise.all([
      Customer.find(scope)
        .select("_id customerCode name mobile isActive openingBalance")
        .sort({ name: 1, _id: 1 })
        .lean()
        .exec(),
      Sale.aggregate<PeriodGroup>([
        {
          $match: {
            ...scope,
            isActive: true,
            saleDate: dates,
            customer: { $type: "objectId" },
          },
        },
        {
          $group: {
            _id: "$customer",
            count: { $sum: 1 },
            amount: { $sum: "$grandTotal" },
            due: { $sum: "$dueAmount" },
          },
        },
      ]).exec(),
    ]);
    const groups = byId(sales);
    return customers
      .map((customer) => {
        const id = String(customer._id),
          group = groups.get(id);
        const balance = customerBalance(Number(customer.openingBalance ?? 0));
        return {
          id,
          customerNo: customer.customerCode,
          name: customer.name,
          mobile: customer.mobile,
          totalInvoices: group?.count ?? 0,
          totalSales: reportMoney(group?.amount ?? 0),
          // Both legacy UI due/balance fields show the true current receivable.
          totalDue: balance,
          balance,
          recordedInvoiceDue: reportMoney(group?.due ?? 0),
          isActive: customer.isActive,
        };
      })
      .filter(
        (row) => row.isActive || row.balance > 0 || row.totalInvoices > 0,
      );
  }

  async getSupplierReport(workspace: BusinessWorkspace, range: ReportRange) {
    const scope = await reportScope(workspace);
    const dates = periodFilter(range);
    const [suppliers, periodPurchases, allPurchaseDues, previousPayments] =
      await Promise.all([
        Supplier.find(scope)
          .select("_id supplierCode name mobile isActive openingBalance")
          .sort({ name: 1, _id: 1 })
          .lean()
          .exec(),
        Purchase.aggregate<PeriodGroup>([
          { $match: { ...scope, isActive: true, purchaseDate: dates } },
          {
            $group: {
              _id: "$supplier",
              count: { $sum: 1 },
              amount: { $sum: "$grandTotal" },
              due: { $sum: "$dueAmount" },
            },
          },
        ]).exec(),
        Purchase.aggregate<AmountGroup>([
          { $match: { ...scope, isActive: true } },
          { $group: { _id: "$supplier", amount: { $sum: "$dueAmount" } } },
        ]).exec(),
        SupplierPayment.aggregate<AmountGroup>([
          { $match: { ...scope, isActive: true, paymentType: "PREVIOUS_DUE" } },
          { $group: { _id: "$supplier", amount: { $sum: "$amount" } } },
        ]).exec(),
      ]);
    const period = byId(periodPurchases),
      all = byId(allPurchaseDues),
      paid = byId(previousPayments);
    return suppliers
      .map((supplier) => {
        const id = String(supplier._id),
          group = period.get(id);
        const balance = supplierBalance(
          Number(supplier.openingBalance ?? 0),
          all.get(id)?.amount ?? 0,
          paid.get(id)?.amount ?? 0,
        );
        return {
          id,
          supplierNo: supplier.supplierCode,
          name: supplier.name,
          mobile: supplier.mobile,
          totalPurchases: group?.count ?? 0,
          purchaseAmount: reportMoney(group?.amount ?? 0),
          balance,
          recordedPurchaseDue: reportMoney(group?.due ?? 0),
          isActive: supplier.isActive,
        };
      })
      .filter(
        (row) => row.isActive || row.balance > 0 || row.totalPurchases > 0,
      );
  }

  async getProfitLossReport(workspace: BusinessWorkspace, range: ReportRange) {
    const scope = await reportScope(workspace);
    const dates = periodFilter(range);
    // Read projected snapshot fields, not live product costs. All amounts are
    // accumulated in integer paise to avoid binary floating drift.
    const months = new Map<string, MonthTotals>();
    function month(key: string) {
      let row = months.get(key);
      if (!row) {
        row = {
          sales: 0,
          tax: 0,
          cost: 0,
          netSales: 0,
          grossProfit: 0,
          purchases: 0,
          expenses: 0,
        };
        months.set(key, row);
      }
      return row;
    }
    // Cursor reads keep memory bounded when reporting long periods.
    for await (const sale of Sale.find({
      ...scope,
      isActive: true,
      saleDate: dates,
    })
      .select(
        "saleDate grandTotal taxAmount items.quantity items.purchasePrice",
      )
      .lean()
      .cursor()) {
      const row = month(reportMonth(sale.saleDate));
      const f = saleFinancials(sale);
      row.sales = addCents(row.sales, f.billed);
      row.tax = addCents(row.tax, f.tax);
      row.cost = addCents(row.cost, f.cost);
      row.netSales = addCents(row.netSales, f.netSales);
      row.grossProfit = addCents(row.grossProfit, f.grossProfit);
    }
    for await (const purchase of Purchase.find({
      ...scope,
      isActive: true,
      purchaseDate: dates,
    })
      .select("purchaseDate grandTotal")
      .lean()
      .cursor()) {
      const row = month(reportMonth(purchase.purchaseDate));
      row.purchases = addCents(row.purchases, moneyCents(purchase.grandTotal));
    }
    for await (const expense of Expense.find({
      ...scope,
      isActive: true,
      expenseDate: dates,
    })
      .select("expenseDate amount")
      .lean()
      .cursor()) {
      const row = month(reportMonth(expense.expenseDate));
      row.expenses = addCents(row.expenses, moneyCents(expense.amount));
    }
    return [...months.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([id, row]) => {
        const netProfit = addCents(row.grossProfit, -row.expenses) / 100;
        return {
          id,
          month: reportMonthLabel(id),
          sales: row.sales / 100,
          purchases: row.purchases / 100,
          expenses: row.expenses / 100,
          profit: netProfit,
          netProfit,
          grossProfit: row.grossProfit / 100,
          netSales: row.netSales / 100,
          outputTax: row.tax / 100,
          costOfGoodsSold: row.cost / 100,
        };
      });
  }

  async getGSTReport(workspace: BusinessWorkspace, range: ReportRange) {
    const scope = await reportScope(workspace);
    const dates = periodFilter(range);
    const groups = new Map<
      number,
      { taxableAmount: number; gstAmount: number }
    >();
    let recordedGST = 0,
      calculatedGST = 0,
      invoiceDiscount = 0;
    let mismatchedInvoices = 0;
    for await (const sale of Sale.find({
      ...scope,
      isActive: true,
      saleDate: dates,
    })
      .select(
        "taxAmount discount items.sellingPrice items.quantity items.discount items.tax",
      )
      .lean()
      .cursor()) {
      const actual = moneyCents(sale.taxAmount);
      recordedGST = addCents(recordedGST, actual);
      invoiceDiscount = addCents(
        invoiceDiscount,
        moneyCents(sale.discount ?? 0),
      );
      let invoiceTax = 0;
      for (const item of sale.items) {
        const f = gstLine(item);
        const row = groups.get(f.rate) ?? { taxableAmount: 0, gstAmount: 0 };
        row.taxableAmount = addCents(row.taxableAmount, f.taxableAmount);
        row.gstAmount = addCents(row.gstAmount, f.gstAmount);
        groups.set(f.rate, row);
        invoiceTax = addCents(invoiceTax, f.gstAmount);
      }
      calculatedGST = addCents(calculatedGST, invoiceTax);
      if (invoiceTax !== actual) mismatchedInvoices++;
    }
    return {
      rows: [...groups.entries()]
        .sort(([a], [b]) => a - b)
        .map(([taxRate, row]) => ({
          taxRate,
          taxableAmount: row.taxableAmount / 100,
          gstAmount: row.gstAmount / 100,
        })),
      recordedGST: recordedGST / 100,
      calculatedGST: calculatedGST / 100,
      difference: addCents(recordedGST, -calculatedGST) / 100,
      invoiceDiscount: invoiceDiscount / 100,
      mismatchedInvoices,
    };
  }

  async getSummary(workspace: BusinessWorkspace, range: ReportRange) {
    const scope = await reportScope(workspace);
    const dates = periodFilter(range),
      active = { ...scope, isActive: true };
    const [sales, purchases, expenses, customers, suppliers, products] =
      await Promise.all([
        Sale.countDocuments({ ...active, saleDate: dates }).exec(),
        Purchase.countDocuments({ ...active, purchaseDate: dates }).exec(),
        Expense.countDocuments({ ...active, expenseDate: dates }).exec(),
        Customer.countDocuments(active).exec(),
        Supplier.countDocuments(active).exec(),
        Product.countDocuments({ ...active, isDeleted: false }).exec(),
      ]);
    return { sales, purchases, expenses, customers, suppliers, products };
  }
}
export default new ReportRepository();
