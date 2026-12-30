"use client";

import { useMemo, useState, useEffect, useCallback } from "react";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";

import type { Expense } from "../types/expense";
import { expenseService, localDate } from "../services/expense.service";

import ExpenseStats from "../components/ExpenseStats";
import ExpenseTable from "../components/ExpenseTable";
import ExpenseTableFilter from "../components/ExpenseTableFilter";

import PageContainer from "@/features/shared/ui/layout/PageContainer";
import PageHeader from "@/features/shared/ui/layout/PageHeader";
import PageToolbar from "@/features/shared/ui/layout/PageToolbar";

import SearchInput from "@/features/shared/ui/forms/SearchInput";

import DeleteDialog from "@/features/shared/ui/dialogs/DeleteDialog";
import ProgressDialog from "@/features/shared/ui/dialogs/ProgressDialog";

import EmptyState from "@/features/shared/ui/cards/EmptyState";

import { Button } from "@/components/ui/button";

export default function ExpensesPage() {
  const router = useRouter();

  const [search, setSearch] = useState("");

  const [status, setStatus] = useState("ALL");

  const [sort, setSort] = useState("NEWEST");

  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [fetching, setFetching] = useState(true);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    setFetching(true);
    setError("");
    try {
      setExpenses(await expenseService.list());
    } catch {
      setExpenses([]);
      setError("Unable to load business expenses.");
    } finally {
      setFetching(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const [loading, setLoading] = useState(false);

  const [selectedExpense, setSelectedExpense] = useState<Expense | null>(null);

  const [deleteOpen, setDeleteOpen] = useState(false);

  const filteredExpenses = useMemo(() => {
    const keyword = search.trim().toLowerCase();

    let data = expenses.filter((expense) => {
      const matchesSearch =
        expense.expenseNo.toLowerCase().includes(keyword) ||
        expense.title.toLowerCase().includes(keyword);

      const matchesStatus = status === "ALL" ? true : expense.status === status;

      return matchesSearch && matchesStatus;
    });

    data = [...data].sort((a, b) => {
      if (sort === "AMOUNT_ASC") return a.amount - b.amount;
      if (sort === "AMOUNT_DESC") return b.amount - a.amount;
      if (sort === "OLDEST") {
        return a.date.localeCompare(b.date);
      }

      return b.date.localeCompare(a.date);
    });

    return data;
  }, [search, status, sort, expenses]);

  async function handleDelete() {
    if (!selectedExpense) return;

    setLoading(true);

    try {
      await expenseService.remove(selectedExpense.id);
      setDeleteOpen(false);
      setSelectedExpense(null);
      await load();
    } catch {
      toast.error("Expense deletion failed.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <PageContainer className="space-y-4 pb-24">
      <PageHeader
        title="Expenses"
        description="Track and manage all business expenses."
        action={
          <Button onClick={() => router.push("/expenses/new")}>
            <Plus className="mr-2 h-4 w-4" />
            Add Expense
          </Button>
        }
      />

      {fetching ? (
        <p>Loading expenses...</p>
      ) : error ? (
        <p role="alert">
          {error} <Button onClick={() => void load()}>Retry</Button>
        </p>
      ) : (
        <ExpenseStats
          todayExpense={expenses
            .filter((e) => e.date === localDate())
            .reduce((a, e) => a + e.amount, 0)}
          monthExpense={expenses
            .filter((e) => e.date.startsWith(localDate().slice(0, 7)))
            .reduce((a, e) => a + e.amount, 0)}
          yearExpense={expenses
            .filter((e) => e.date.startsWith(localDate().slice(0, 4)))
            .reduce((a, e) => a + e.amount, 0)}
          pendingExpense={0}
          todayCount={expenses.filter((e) => e.date === localDate()).length}
          monthCount={
            expenses.filter((e) => e.date.startsWith(localDate().slice(0, 7)))
              .length
          }
          yearCount={
            expenses.filter((e) => e.date.startsWith(localDate().slice(0, 4)))
              .length
          }
        />
      )}
      {fetching || error ? null : filteredExpenses.length === 0 ? (
        <EmptyState
          title="No Expenses Found"
          description="Create your first expense to start tracking business expenses."
          actionLabel="Add Expense"
          onAction={() => router.push("/expenses/new")}
        />
      ) : (
        <>
          <ExpenseTableFilter
            total={filteredExpenses.length}
            search={search}
            onSearchChange={setSearch}
            status={status}
            onStatusChange={setStatus}
            sort={sort}
            onSortChange={setSort}
          />

          <ExpenseTable
            expenses={filteredExpenses}
            onDelete={(expense) => {
              setSelectedExpense(expense);
              setDeleteOpen(true);
            }}
          />
        </>
      )}

      <DeleteDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        entityType="Expense"
        entityName={selectedExpense?.title ?? ""}
        loading={loading}
        onConfirm={handleDelete}
      />

      <ProgressDialog
        open={loading}
        title="Deleting Expense"
        description="Please wait while we delete the expense."
      />
    </PageContainer>
  );
}
