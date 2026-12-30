import api from "@/lib/api";
import { collectPages } from "@/lib/phase18-pages";
import type { Expense } from "../types/expense";
import type { ExpenseFormValues } from "../components/ExpenseForm";
export const expenseCategories = [
  "Electricity",
  "Fuel",
  "Internet",
  "Maintenance",
  "Miscellaneous",
  "Office",
  "Rent",
  "Repair",
  "Salary",
  "Transport",
] as const;
type Row = {
  _id: string;
  expenseNo: string;
  title: string;
  category: string;
  expenseDate: string;
  notes?: string;
  amount: number;
  paymentMethod: Expense["paymentMethod"];
  isActive: boolean;
};
const map = (r: Row): Expense => ({
  id: r._id,
  expenseNo: r.expenseNo,
  title: r.title,
  category: r.category,
  date: r.expenseDate.slice(0, 10),
  ...(r.notes !== undefined ? { description: r.notes } : {}),
  amount: r.amount,
  paymentMethod: r.paymentMethod,
  isActive: r.isActive,
  status: r.isActive ? "PAID" : "CANCELLED",
});
const body = (v: ExpenseFormValues) => ({
  title: v.title.trim(),
  category: v.category,
  expenseDate: v.date,
  notes: v.description.trim(),
  amount: v.amount,
  paymentMethod: v.paymentMethod,
});
export const expenseService = {
  async list() {
    const rows = await collectPages<Row>(async (page) => {
      const {
        data: { data },
      } = await api.get<{
        data: { items: Row[]; pagination: { totalPages: number } };
      }>("/expenses", { params: { page, limit: 100, isActive: true } });
      return { items: data.items, totalPages: data.pagination.totalPages };
    });
    return rows.map(map);
  },
  async get(id: string) {
    const r = await api.get<{ data: Row }>(
      `/expenses/${encodeURIComponent(id)}`,
    );
    return map(r.data.data);
  },
  async create(v: ExpenseFormValues) {
    await api.post("/expenses", body(v));
  },
  async update(id: string, v: ExpenseFormValues) {
    await api.put(`/expenses/${encodeURIComponent(id)}`, body(v));
  },
  async remove(id: string) {
    await api.delete(`/expenses/${encodeURIComponent(id)}`);
  },
};
export function localDate() {
  const d = new Date();
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
