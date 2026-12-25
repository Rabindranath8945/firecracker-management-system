import DashboardRepository from "../repositories/dashboard.repository.js";
import UserService from "../../user/services/user.service.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import type { DashboardSummary } from "../interfaces/dashboard.interface.js";

class DashboardService {
  async getDashboard(workspace: BusinessWorkspace): Promise<DashboardSummary> {
    const data = await DashboardRepository.getDashboard(workspace);
    const user = await UserService.getCurrentUser(workspace.userId);
    const userName =
      [user.firstName, user.lastName].filter(Boolean).join(" ").trim() ||
      user.email?.split("@")[0] ||
      "User";

    // Preserve the existing API fields. Business public code is distinct from
    // the database ObjectId used internally for scope.
    return {
      business: data.business,
      owner: { name: userName, role: user.role },
      todaySales: data.todaySales,
      todayProfit: data.todayProfit,
      monthlyRevenue: data.monthlyRevenue,
      outstandingPayments: data.outstandingPayments,
      totalProducts: data.totalProducts,
      totalCustomers: data.totalCustomers,
      totalSuppliers: data.totalSuppliers,
      lowStock: data.lowStock,
      weeklySales: data.weeklySales,
      salesGrowth: data.salesGrowth,
      salesChart: data.salesChart,
      lowStockProducts: data.lowStockProducts,
      recentActivities: data.recentActivities,
      insights: data.insights,
    };
  }
}
export default new DashboardService();
