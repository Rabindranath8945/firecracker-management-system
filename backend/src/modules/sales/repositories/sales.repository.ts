import { Types, type ClientSession } from "mongoose";
import {
  dashboardPeriod,
  dashboardMoney,
} from "../../dashboard/helpers/dashboard-period.js";
import Sale from "../models/sales.model.js";
import type { ISale } from "../interfaces/sales.interface.js";
import type { ISaleInvoice } from "../interfaces/sale-invoice.interface.js";
export interface SaleQueryOptions {
  page?: number;
  limit?: number;
  search?: string;
  customer?: string;
  paymentStatus?: string;
  paymentMethod?: string;
  fromDate?: Date;
  toDate?: Date;
  isActive?: boolean;
  sort?: string;
  order?: "asc" | "desc";
}
const fields = "customerCode name mobile email address gstNo";
const sortFields = new Set([
  "saleDate",
  "createdAt",
  "updatedAt",
  "saleNo",
  "invoiceNo",
  "grandTotal",
  "paidAmount",
  "dueAmount",
  "paymentStatus",
]);
const esc = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
class SalesRepository {
  private scope(businessId?: string) {
    if (!businessId || !Types.ObjectId.isValid(businessId))
      throw new Error("Verified sales business scope required.");
    return { businessId: new Types.ObjectId(businessId) };
  }
  private customerPopulation(businessId?: string) {
    return { path: "customer", match: this.scope(businessId), select: fields };
  }
  async create(
    data: Partial<ISale>,
    session?: ClientSession,
    businessId?: string,
  ) {
    const scope = this.scope(businessId);
    if (!session?.inTransaction())
      throw new Error("Active sale transaction required.");
    const [sale] = await Sale.create([{ ...data, ...scope }], { session });
    if (!sale) throw new Error("Sale not created.");
    return sale;
  }
  async find(businessId?: string) {
    return Sale.find(this.scope(businessId));
  }
  async clearBusinessData(
    _businessId: string,
  ): Promise<{ acknowledged: boolean; deletedCount: number }> {
    throw new Error(
      "Sales data clearing disabled pending coordinated backup/restore audit.",
    );
  }
  async findById(id: string, session?: ClientSession, businessId?: string) {
    if (!Types.ObjectId.isValid(id)) return null;
    const query = Sale.findOne({ ...this.scope(businessId), _id: id }).populate(
      this.customerPopulation(businessId),
    );
    if (session) query.session(session);
    return query.exec();
  }
  async findRawById(id: string, businessId: string, session: ClientSession) {
    if (!Types.ObjectId.isValid(id)) return null;
    return Sale.findOne({ ...this.scope(businessId), _id: id })
      .session(session)
      .exec();
  }
  async findBySaleNo(saleNo: string, businessId?: string) {
    return Sale.findOne({
      ...this.scope(businessId),
      saleNo: saleNo.trim().toUpperCase(),
    });
  }
  async findByInvoiceNo(invoiceNo: string, businessId?: string) {
    return Sale.findOne({
      ...this.scope(businessId),
      invoiceNo: invoiceNo.trim().toUpperCase(),
    });
  }
  async findAll(options: SaleQueryOptions = {}, businessId?: string) {
    const {
      page = 1,
      limit = 20,
      search,
      customer,
      paymentStatus,
      paymentMethod,
      fromDate,
      toDate,
      isActive = true,
      sort = "saleDate",
      order = "desc",
    } = options;
    const query: Record<string, unknown> = {
      ...this.scope(businessId),
      isActive,
    };
    if (search?.trim()) {
      const keyword = new RegExp(esc(search.trim().slice(0, 120)), "i");
      query.$or = [{ saleNo: keyword }, { invoiceNo: keyword }];
    }
    if (customer !== undefined) {
      if (!Types.ObjectId.isValid(customer))
        throw new Error("Invalid customer id.");
      query.customer = new Types.ObjectId(customer);
    }
    if (paymentStatus !== undefined) {
      if (!["PAID", "PARTIAL", "DUE"].includes(paymentStatus))
        throw new Error("Invalid payment status.");
      query.paymentStatus = paymentStatus;
    }
    if (paymentMethod !== undefined) {
      if (
        !["CASH", "UPI", "CARD", "BANK", "CREDIT", "MIXED"].includes(
          paymentMethod,
        )
      )
        throw new Error("Invalid payment method.");
      query["payment.method"] = paymentMethod;
    }
    if (fromDate || toDate) {
      const range: Record<string, Date> = {};
      if (fromDate) {
        if (!Number.isFinite(fromDate.getTime()))
          throw new Error("Invalid from date.");
        range.$gte = fromDate;
      }
      if (toDate) {
        if (!Number.isFinite(toDate.getTime()))
          throw new Error("Invalid to date.");
        range.$lte = toDate;
      }
      if (fromDate && toDate && fromDate > toDate)
        throw new Error("Invalid sale date range.");
      query.saleDate = range;
    }
    const p =
        Number.isSafeInteger(page) && page > 0 ? Math.min(page, 1000000) : 1,
      l = Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, 100) : 20;
    const [items, total] = await Promise.all([
      Sale.find(query)
        .populate(this.customerPopulation(businessId))
        .sort({
          [sortFields.has(sort) ? sort : "saleDate"]: order === "asc" ? 1 : -1,
          _id: 1,
        })
        .skip((p - 1) * l)
        .limit(l)
        .exec(),
      Sale.countDocuments(query),
    ]);
    const totalPages = Math.ceil(total / l);
    return {
      items,
      pagination: {
        page: p,
        limit: l,
        total,
        totalPages,
        hasNextPage: p < totalPages,
        hasPreviousPage: p > 1,
      },
    };
  }
  async getTodaySummary(businessId?: string) {
    const { today: start, tomorrow: end } = dashboardPeriod();
    const rows = await Sale.aggregate([
      {
        $match: {
          ...this.scope(businessId),
          isActive: true,
          saleDate: { $gte: start, $lt: end },
        },
      },
      {
        $group: {
          _id: null,
          todaySales: { $sum: "$grandTotal" },
          todayOrders: { $sum: 1 },
          itemsSold: { $sum: { $sum: "$items.quantity" } },
          todayProfit: {
            $sum: {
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
      },
      {
        $project: {
          _id: 0,
          todaySales: 1,
          todayOrders: 1,
          itemsSold: 1,
          todayProfit: 1,
        },
      },
    ]);
    const row = rows[0] ?? {
      todaySales: 0,
      todayOrders: 0,
      itemsSold: 0,
      todayProfit: 0,
    };
    return {
      todaySales: dashboardMoney(row.todaySales),
      todayOrders: row.todayOrders,
      itemsSold: row.itemsSold,
      todayProfit: dashboardMoney(row.todayProfit),
    };
  }
  async getSaleCodes(session?: ClientSession, businessId?: string) {
    const query = Sale.find(this.scope(businessId))
      .select("saleNo -_id")
      .lean();
    if (session) query.session(session);
    return query.exec();
  }
  async getInvoiceCodes(session: ClientSession, businessId: string) {
    return Sale.find(this.scope(businessId))
      .select("invoiceNo -_id")
      .session(session)
      .lean()
      .exec();
  }
  async update(
    id: string,
    data: Partial<ISale>,
    session?: ClientSession,
    businessId?: string,
  ) {
    const scope = this.scope(businessId);
    if (!session?.inTransaction())
      throw new Error("Active sale transaction required.");
    const fields = [
      "customer",
      "payment",
      "paymentStatus",
      "paidAmount",
      "dueAmount",
      "notes",
      "isActive",
      "updatedBy",
    ] as const;
    const changes = Object.fromEntries(
      fields.filter((k) => data[k] !== undefined).map((k) => [k, data[k]]),
    );
    return Sale.findOneAndUpdate(
      { ...scope, _id: id, isActive: true },
      { $set: changes },
      { returnDocument: "after", runValidators: true, session },
    );
  }
  async delete(_id: string, _session?: ClientSession): Promise<ISale | null> {
    throw new Error(
      "Hard deletion of sales is prohibited. Use the transactional cancellation workflow.",
    );
  }
  async findAllForExport(businessId?: string) {
    return Sale.find({ ...this.scope(businessId), isActive: true })
      .populate(this.customerPopulation(businessId))
      .sort({ saleDate: -1, _id: 1 })
      .exec();
  }
  async findAllForBusinessExport(businessId: string) {
    return Sale.find({ ...this.scope(businessId), isActive: true })
      .populate(this.customerPopulation(businessId))
      .sort({ saleDate: -1, _id: 1 })
      .lean()
      .exec();
  }
  async findBySaleNoForBusiness(saleNo: string, businessId: string) {
    return Sale.findOne({
      ...this.scope(businessId),
      saleNo: saleNo.trim().toUpperCase(),
    })
      .lean()
      .exec();
  }
  async findByInvoiceNoForBusiness(invoiceNo: string, businessId: string) {
    return Sale.findOne({
      ...this.scope(businessId),
      invoiceNo: invoiceNo.trim().toUpperCase(),
    })
      .lean()
      .exec();
  }
  async bulkCreate(_sales: Partial<ISale>[]): Promise<ISale[]> {
    throw new Error(
      "Direct sale import is disabled until transactional import integration is complete.",
    );
  }
  async findBySaleNos(saleNos: string[], businessId?: string) {
    return Sale.find({
      ...this.scope(businessId),
      saleNo: { $in: saleNos },
    }).select("saleNo");
  }
  async findInvoiceById(
    id: string,
    businessId?: string,
  ): Promise<ISaleInvoice | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    return Sale.findOne({ ...this.scope(businessId), _id: id, isActive: true })
      .select(
        "businessId saleNo invoiceNo saleDate customer items subtotal discount taxAmount grandTotal paidAmount dueAmount payment paymentStatus notes",
      )
      .populate(this.customerPopulation(businessId))
      .lean<ISaleInvoice>()
      .exec();
  }
}
export default new SalesRepository();
