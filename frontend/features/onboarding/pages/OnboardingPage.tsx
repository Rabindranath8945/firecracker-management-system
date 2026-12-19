"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";

import { useBusiness } from "@/features/business/hooks/useBusiness";

import BusinessSelectionScreen from "../components/BusinessSelectionScreen";
import BusinessInfoScreen from "../components/BusinessInfoScreen";
import ProgressScreen from "../components/ProgressScreen";

import type { BusinessInfo, OnboardingStep } from "../types/onboarding.types";

/* -------------------------------------------------------------------------- */
/* Supported Business Types                                                    */
/* -------------------------------------------------------------------------- */

const BUSINESS_TYPES = [
  "GENERAL_STORE",
  "MEDICAL",
  "GROCERY",
  "HARDWARE",
  "STATIONERY",
  "ELECTRONICS",
  "CLOTHING",
  "RESTAURANT",
] as const;

type SupportedBusinessType = (typeof BUSINESS_TYPES)[number];

function isValidBusinessType(value: string): value is SupportedBusinessType {
  return BUSINESS_TYPES.some((type) => type === value);
}

/* -------------------------------------------------------------------------- */
/* Onboarding Content                                                          */
/* -------------------------------------------------------------------------- */

function OnboardingContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const { createBusiness } = useBusiness();

  const initialStep: OnboardingStep =
    searchParams.get("step") === "business-info" ? "business-info" : "business";

  const [step, setStep] = useState<OnboardingStep>(initialStep);

  /* ------------------------------------------------------------------------ */
  /* Create Business                                                          */
  /* ------------------------------------------------------------------------ */

  const setupBusiness = async () => {
    const storedInfo = sessionStorage.getItem("business-info");

    const storedType =
      sessionStorage.getItem("business-type") ?? "GENERAL_STORE";

    if (!storedInfo) {
      throw new Error("Business information is missing.");
    }

    if (!isValidBusinessType(storedType)) {
      throw new Error("Invalid business type.");
    }

    const info = JSON.parse(storedInfo) as BusinessInfo;

    const businessName = info.businessName?.trim();

    if (!businessName || businessName.length < 2) {
      throw new Error("Please enter a valid business name.");
    }

    return createBusiness({
      name: businessName,

      type: storedType,

      ...(info.mobile?.trim() && {
        phone: info.mobile.trim(),
      }),

      ...(info.address?.trim() && {
        address: info.address.trim(),
      }),
    });
  };

  /* ------------------------------------------------------------------------ */
  /* Complete Business Setup                                                  */
  /* ------------------------------------------------------------------------ */

  const handleCompleteSetup = async () => {
    try {
      await setupBusiness();

      /* Save onboarding status */

      localStorage.setItem("onboarding-completed", "true");

      /* Clear temporary setup data */

      sessionStorage.removeItem("business-info");
      sessionStorage.removeItem("business-type");

      /* Success notification */

      toast.success("Business created successfully.");

      /* Navigate to business selection */

      router.replace("/business/select");
    } catch (error) {
      console.error("Failed to create business:", error);

      toast.error(
        error instanceof Error
          ? error.message
          : "Unable to create your business.",
      );

      /* Allow ProgressScreen to detect failure */

      throw error;
    }
  };

  /* ------------------------------------------------------------------------ */
  /* Business Selection                                                       */
  /* ------------------------------------------------------------------------ */

  if (step === "business") {
    return (
      <BusinessSelectionScreen
        onNext={(businessType) => {
          if (!isValidBusinessType(businessType)) {
            toast.error("Invalid business type.");
            return;
          }

          sessionStorage.setItem("business-type", businessType);

          setStep("business-info");
        }}
      />
    );
  }

  /* ------------------------------------------------------------------------ */
  /* Business Information                                                     */
  /* ------------------------------------------------------------------------ */

  if (step === "business-info") {
    return (
      <BusinessInfoScreen
        onNext={(data) => {
          sessionStorage.setItem("business-info", JSON.stringify(data));

          setStep("progress");
        }}
        onSkip={() => {
          const defaultBusinessInfo: BusinessInfo = {
            businessName: "My Business",
            ownerName: "",
            mobile: "",
            gstNo: "",
            address: "",
          };

          sessionStorage.setItem(
            "business-info",
            JSON.stringify(defaultBusinessInfo),
          );

          setStep("progress");
        }}
      />
    );
  }

  /* ------------------------------------------------------------------------ */
  /* Progress / Create Business                                               */
  /* ------------------------------------------------------------------------ */

  if (step === "progress") {
    return <ProgressScreen onComplete={handleCompleteSetup} />;
  }

  return null;
}

/* -------------------------------------------------------------------------- */
/* Onboarding Page                                                             */
/* -------------------------------------------------------------------------- */

export default function OnboardingPage() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center bg-background">
          <div className="flex flex-col items-center gap-3">
            <div className="h-8 w-8 animate-spin rounded-full border-4 border-sky-100 border-t-sky-600" />

            <p className="text-sm text-muted-foreground">
              Loading onboarding...
            </p>
          </div>
        </main>
      }
    >
      <OnboardingContent />
    </Suspense>
  );
}
