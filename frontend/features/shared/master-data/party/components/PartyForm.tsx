"use client";

import { FormProvider, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";

import type { PartyConfig } from "../constants";

import {
  partySchema,
  PartyFormInput,
  PartyFormValues,
} from "../lib/party-schema";

import PartyHeader from "./PartyHeader";
import PartyBasicInfo from "./PartyBasicInfo";
import PartyBusinessInfo from "./PartyBusinessInfo";
import PartyAddress from "./PartyAddress";
import PartyStatus from "./PartyStatus";
import PartyFooter from "./PartyFooter";

interface PartyFormProps {
  config: PartyConfig;
  mode?: "create" | "edit";
  loading?: boolean;
  defaultValues?: Partial<PartyFormValues>;
  onSubmit: (values: PartyFormValues) => Promise<void>;
  offlineDraft?: boolean;
  onCancel?: () => void;
}

export default function PartyForm({
  config,
  mode = "create",
  loading = false,
  defaultValues,
  onSubmit,
  offlineDraft = false,
  onCancel,
}: PartyFormProps) {
  const router = useRouter();

  const methods = useForm<PartyFormInput, unknown, PartyFormValues>({
    resolver: zodResolver(partySchema),

    defaultValues: {
      name: "",
      mobile: "",
      email: "",
      address: "",
      city: "",
      state: "",
      pinCode: "",
      gstNo: "",
      openingBalance: 0,
      type: config.primaryType,
      isActive: true,
      ...defaultValues,
    },
  });

  async function handleFormSubmit(values: PartyFormValues) {
    if (loading) return;

    await onSubmit(values);
  }

  return (
    <FormProvider {...methods}>
      <div className="mx-auto w-full max-w-4xl px-4 py-5 pb-28 sm:px-6 lg:px-8">
        <form
          onSubmit={methods.handleSubmit(handleFormSubmit)}
          className="space-y-6"
        >
          <PartyHeader
            title={mode === "edit" ? config.editTitle : config.title}
            description={
              offlineDraft
                ? "Save a local draft. Server confirmation is required."
                : config.description
            }
            backLabel={config.plural}
            module={config.primaryType === "CUSTOMER" ? "customer" : "supplier"}
          />

          <PartyBasicInfo config={config} />

          <PartyBusinessInfo config={config} offlineDraft={offlineDraft} />

          <PartyAddress />

          <PartyStatus />

          <PartyFooter
            loading={loading}
            saveLabel={offlineDraft ? "Save local draft" : config.saveButton}
            onCancel={onCancel ?? (() => router.back())}
          />
        </form>
      </div>
    </FormProvider>
  );
}
