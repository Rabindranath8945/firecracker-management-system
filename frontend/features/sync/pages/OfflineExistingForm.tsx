"use client";
import { useRef, useState } from "react";
import PartyForm from "@/features/shared/master-data/party/components/PartyForm";
import { PARTY_CONFIG } from "@/features/shared/master-data/party/constants";
import type { PartyFormValues } from "@/features/shared/master-data/party/lib/party-schema";
import ExpenseForm, {
  type ExpenseFormValues,
} from "@/features/expenses/components/ExpenseForm";
import { captureScope, assertScope } from "@/libs/offline/v2/store";
import { stageChange, offlineDraftsEnabled } from "@/libs/offline/v2/engine";
import { prepareModule } from "@/libs/offline/v2/module-contract";
import {
  partyPayload,
  expensePayload,
} from "@/libs/offline/v2/screen-contract";
import type { RecordSnapshot, JsonObject } from "@/libs/offline/v2/protocol";
import { useOfflineSessionStore } from "@/features/auth/store/offline-session.store";

export default function OfflineExistingForm({
  entity,
  target,
  operation,
  onCancel,
  onSaved,
}: {
  entity: "CUSTOMER" | "SUPPLIER" | "EXPENSE";
  target: RecordSnapshot | undefined;
  operation: "CREATE" | "UPDATE";
  onCancel: () => void;
  onSaved: () => void;
}) {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const fields = target?.fields;
  const text = (key: string) =>
    typeof fields?.[key] === "string" ? String(fields[key]) : "";
  async function save(values: JsonObject) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      if (
        !offlineDraftsEnabled() ||
        useOfflineSessionStore.getState().mode !== "offline"
      )
        throw new Error("Verified offline workspace required.");
      if (entity === "EXPENSE" && operation !== "CREATE")
        throw new Error("Historical expenses cannot be edited offline.");
      const scope = captureScope();
      const data =
        entity === "EXPENSE"
          ? expensePayload(values)
          : partyPayload(
              entity,
              values,
              operation === "UPDATE" ? fields : undefined,
            );
      if (!Object.keys(data).length) throw new Error("No changes to save.");
      if (
        !window.confirm(
          "Save this as an unconfirmed local draft, not a finalized ERP record?",
        )
      )
        return;
      await stageChange(
        scope,
        entity,
        operation,
        prepareModule(entity, operation, data, target),
      );
      assertScope(scope);
      onSaved();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Draft not confirmed.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const defaults: Partial<PartyFormValues> =
    entity === "EXPENSE"
      ? {}
      : {
          name: text("name"),
          mobile: text("mobile"),
          email: text("email"),
          address: text("address"),
          city: text("city"),
          state: text("state"),
          pinCode: text("pinCode"),
          gstNo: text("gstNo"),
          openingBalance: 0,
          type: entity,
          isActive: target ? fields?.isActive === true : true,
        };
  return (
    <section className="space-y-2">
      <p className="rounded border p-3 text-sm">
        Unconfirmed local draft only. No official record, balance or number is created
        until the server confirms.
      </p>
      {message && (
        <p role="alert" className="rounded border p-3 text-sm text-red-600">
          {message}
        </p>
      )}
      {entity === "EXPENSE" ? (
        <ExpenseForm
          offlineDraft
          busy={busy}
          onCancel={onCancel}
          onSubmit={(values: ExpenseFormValues) => save({ ...values })}
        />
      ) : (
        <PartyForm
          offlineDraft
          config={
            entity === "CUSTOMER"
              ? PARTY_CONFIG.customer
              : PARTY_CONFIG.supplier
          }
          mode={operation === "UPDATE" ? "edit" : "create"}
          defaultValues={defaults}
          loading={busy}
          onCancel={onCancel}
          onSubmit={(values: PartyFormValues) => save({ ...values })}
        />
      )}
    </section>
  );
}
