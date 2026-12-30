"use client";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import EditExpensePage from "@/features/expenses/pages/EditExpensePage";
import { expenseService } from "@/features/expenses/services/expense.service";
import type { Expense } from "@/features/expenses/types/expense";
function Content() {
  const p = useSearchParams();
  const id = p.get("id") ?? p.get("expenseId");
  const [row, setRow] = useState<Expense | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    setRow(null);
    setError("");
    if (id)
      void expenseService
        .get(id)
        .then((r) => {
          if (live) setRow(r);
        })
        .catch(() => {
          if (live) setError("Unable to load expense.");
        });
    return () => {
      live = false;
    };
  }, [id]);
  if (!id || error)
    return <p role="alert">{error || "Expense ID required."}</p>;
  if (!row || row.id !== id) return <p>Loading expense...</p>;
  return (
    <EditExpensePage
      expenseId={id}
      defaultValues={{ ...row, description: row.description ?? "" }}
    />
  );
}
export default function Page() {
  return (
    <Suspense fallback={<p>Loading...</p>}>
      <Content />
    </Suspense>
  );
}
