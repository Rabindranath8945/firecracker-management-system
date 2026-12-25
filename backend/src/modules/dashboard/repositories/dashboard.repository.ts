import { Types } from "mongoose";
import BusinessModel from "../../business/models/business.model.js";
import ProductModel from "../../product/models/product.model.js";
import CustomerModel from "../../customer/models/customer.model.js";
import SupplierModel from "../../supplier/models/supplier.model.js";
import SalesModel from "../../sales/models/sales.model.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import type {
  DashboardData,
  DashboardBusinessInsight,
} from "../interfaces/dashboard.interface.js";
import {
  DASHBOARD_TIME_ZONE,
  dashboardPeriod,
  dashboardMoney,
  summarizeDashboardSales,
  type DashboardDailySale,
} from "../helpers/dashboard-period.js";

function dashboardScope(workspace: BusinessWorkspace) {
  if (
    !workspace ||
    !Types.ObjectId.isValid(workspace.businessId) ||
    !Types.ObjectId.isValid(workspace.ownerId) ||
    !Types.ObjectId.isValid(workspace.userId)
  ) {
    throw new Error("Verified dashboard business workspace required.");
  }
  return { businessId: new Types.ObjectId(workspace.businessId) };
}

class DashboardRepository {
  async getDashboard(
    workspace: BusinessWorkspace,
    now = new Date(),
  ): Promise<DashboardData> {
    // Mongoose does not cast aggregation $match values, so use an actual ObjectId.
    const scope = dashboardScope(workspace);
    const business = await BusinessModel.findOne({
      _id: scope.businessId,
      owner: new Types.ObjectId(workspace.ownerId),
      isActive: true,
      status: "ACTIVE",
    })
      .select("name businessId")
      .lean()
      .exec();
    if (!business) throw new Error("Active dashboard business not found.");

    const period = dashboardPeriod(now);
    const active = { ...scope, isActive: true };
    const activeProducts = { ...active, isDeleted: false };
    const lowStockFilter = {
      ...activeProducts,
      $expr: { $lte: ["$stock", "$minimumStock"] },
    };

    const [
      dailySales,
      customerBalances,
      totalProducts,
      totalCustomers,
      totalSuppliers,
      totalSales,
      lowStock,
      lowStockProductsRaw,
      recentSales,
    ] = await Promise.all([
      SalesModel.aggregate<DashboardDailySale>([
        {
          $match: {
            ...active,
            saleDate: { $gte: period.rangeStart, $lt: period.tomorrow },
          },
        },
        // Gross profit before expenses or overheads: billed amount excluding
        // GST, less original line-item costs. Uses snapshot costs, neither the
        // current product cost nor legacy profit fields that omitted discounts.
        {
          $project: {
            day: {
              $dateToString: {
                format: "%Y-%m-%d",
                date: "$saleDate",
                timezone: DASHBOARD_TIME_ZONE,
              },
            },
            sales: "$grandTotal",
            profit: {
              $subtract: [
                { $subtract: ["$grandTotal", "$taxAmount"] },
                {
                  $reduce: {
                    input: "$items",
                    initialValue: 0,
                    in: {
                      $add: [
                        "$$value",
                        {
                          $round: [
                            {
                              $multiply: [
                                "$$this.quantity",
                                "$$this.purchasePrice",
                              ],
                            },
                            2,
                          ],
                        },
                      ],
                    },
                  },
                },
              ],
            },
          },
        },
        {
          $group: {
            _id: "$day",
            sales: { $sum: "$sales" },
            profit: { $sum: "$profit" },
          },
        },
        { $sort: { _id: 1 } },
      ]).exec(),
      // openingBalance is the current running receivable in this ERP.
      // Do not sum historical sale dues or subtract payment history again.
      // Include positive balances even for inactive customers.
      CustomerModel.aggregate<{ total: number }>([
        { $match: { ...scope, openingBalance: { $gt: 0 } } },
        { $group: { _id: null, total: { $sum: "$openingBalance" } } },
      ]).exec(),
      ProductModel.countDocuments(activeProducts).exec(),
      CustomerModel.countDocuments(active).exec(),
      SupplierModel.countDocuments(active).exec(),
      SalesModel.countDocuments(active).exec(),
      ProductModel.countDocuments(lowStockFilter).exec(),
      ProductModel.find(lowStockFilter)
        .select("_id name stock minimumStock")
        .sort({ stock: 1, name: 1, _id: 1 })
        .limit(5)
        .lean()
        .exec(),
      SalesModel.find(active)
        .select("_id saleNo invoiceNo grandTotal createdAt")
        .sort({ createdAt: -1, _id: -1 })
        .limit(5)
        .lean()
        .exec(),
    ]);

    const metrics = summarizeDashboardSales(dailySales, now);
    const outstandingPayments = dashboardMoney(
      Number(customerBalances[0]?.total ?? 0),
    );
    const lowStockProducts = lowStockProductsRaw.map((product) => ({
      id: product._id.toString(),
      name: product.name,
      stock: Number(product.stock ?? 0),
      minStock: Number(product.minimumStock ?? 0),
    }));
    const recentActivities = recentSales.map((sale) => ({
      id: sale._id.toString(),
      title: "Sale Completed",
      subtitle: sale.invoiceNo || sale.saleNo || "Sale",
      value:
        "₹" +
        dashboardMoney(Number(sale.grandTotal)).toLocaleString("en-IN", {
          maximumFractionDigits: 2,
        }),
      time: new Date(sale.createdAt).toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: DASHBOARD_TIME_ZONE,
      }),
      type: "SALE" as const,
    }));
    const insights: DashboardBusinessInsight[] = [];
    const rupees = (value: number) =>
      "₹" + value.toLocaleString("en-IN", { maximumFractionDigits: 2 });
    if (metrics.todaySales > 0)
      insights.push({
        id: "today-sales",
        title: "Today's Sales",
        description:
          "Today's sales reached " + rupees(metrics.todaySales) + ".",
        type: "SUCCESS",
      });
    if (lowStock > 0)
      insights.push({
        id: "low-stock",
        title: "Low Stock Alert",
        description: lowStock + " products need restocking.",
        type: "WARNING",
      });
    if (outstandingPayments > 0)
      insights.push({
        id: "outstanding",
        title: "Outstanding Payments",
        description: rupees(outstandingPayments) + " is pending collection.",
        type: "SUGGESTION",
      });
    if (metrics.monthlyRevenue > 0)
      insights.push({
        id: "monthly-revenue",
        title: "Monthly Revenue",
        description:
          "Monthly billed sales are " + rupees(metrics.monthlyRevenue) + ".",
        type: "SUGGESTION",
      });

    return {
      business: { name: business.name, businessId: business.businessId },
      ...metrics,
      totalProducts,
      totalCustomers,
      totalSuppliers,
      totalSales,
      outstandingPayments,
      lowStock,
      lowStockProducts,
      recentActivities,
      insights,
    };
  }
}
export default new DashboardRepository();
