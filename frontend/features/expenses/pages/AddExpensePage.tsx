"use client";

import { toast } from "sonner";
import { expenseService } from "../services/expense.service";
import { useState } from "react";
import { useRouter } from "next/navigation";

import ExpenseForm from "../components/ExpenseForm";

import SuccessDialog from "@/features/shared/ui/dialogs/SuccessDialog";

import type { ExpenseFormValues } from "../components/ExpenseForm";

export default function AddExpensePage() {
  const router = useRouter();

  const [formKey, setFormKey] = useState(0);
  const [successOpen, setSuccessOpen] = useState(false);

  async function handleSubmit(values: ExpenseFormValues) {
    try {
      await expenseService.create(values);

      setSuccessOpen(true);
    } catch (error) {
      toast.error(
        "Expense creation was not confirmed. Check the list before retrying.",
      );
    }
  }

  return (
    <>
      <ExpenseForm key={formKey} mode="create" onSubmit={handleSubmit} />

      <SuccessDialog
        open={successOpen}
        title="Expense Added"
        description="Expense has been added successfully."
        primaryLabel="Add Another"
        secondaryLabel="Back to Expenses"
        onPrimary={() => {
          setFormKey((key) => key + 1);
          setSuccessOpen(false);
        }}
        onSecondary={() => {
          router.push("/expenses");
        }}
      />
    </>
  );
}
