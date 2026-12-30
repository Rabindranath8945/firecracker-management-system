"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  Loader2,
  Printer,
  Share2,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { Capacitor } from "@capacitor/core";

import { Button } from "@/components/ui/button";
import api from "@/lib/api";
import { saveOrSharePdf } from "@/lib/report-files";
import { useAuthStore } from "@/features/auth/store/auth.store";
import { useOfflineSessionStore } from "@/features/auth/store/offline-session.store";
import {
  generateSalePDF,
  type BusinessSettings,
  type InvoiceSettings,
  type TaxSettings,
} from "@/features/sales/pdf/generateSalePDF";
import type { Sale } from "@/features/sales/types/Sales.types";

interface SalePrintPageProps {
  saleId: string;
}

interface SettingsData {
  business: BusinessSettings;
  invoice: InvoiceSettings;
  tax: TaxSettings;
}

interface PreparedInvoice {
  scope: string;
  sale: Sale;
  settings: SettingsData;
  blob: Blob;
  url: string;
  filename: string;
}

interface InvoiceFailure {
  scope: string;
  message: string;
}

const MAX_PDF_SIZE = 30 * 1024 * 1024;

function isValidSaleId(value: string): boolean {
  return /^[a-f0-9]{24}$/i.test(value);
}

function messageFrom(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

async function fetchSettings(signal: AbortSignal): Promise<SettingsData> {
  const response = await api.get<{
    success: boolean;
    data: SettingsData;
  }>("/settings", { signal });

  const settings = response.data?.data;

  if (
    !response.data?.success ||
    !settings?.business ||
    !settings.invoice ||
    !settings.tax
  ) {
    throw new Error("Business settings are unavailable.");
  }

  return settings;
}

async function verifyPdf(blob: Blob): Promise<void> {
  if (
    !(blob instanceof Blob) ||
    blob.size < 5 ||
    blob.size > MAX_PDF_SIZE ||
    (await blob.slice(0, 5).text()) !== "%PDF-"
  ) {
    throw new Error("The invoice PDF is invalid or too large.");
  }
}

export default function SalePrintPage({ saleId }: SalePrintPageProps) {
  const router = useRouter();

  const id = saleId.trim().toLowerCase();
  const validId = isValidSaleId(id);

  const userId = useAuthStore((state) => state.user?.id);
  const businessId = useAuthStore((state) => state.user?.currentBusiness);
  const authorized = useAuthStore(
    (state) => state.isAuthenticated && state.user?.isActive === true,
  );
  const mode = useOfflineSessionStore((state) => state.mode);

  const [native, setNative] = useState<boolean | null>(null);
  const [online, setOnline] = useState<boolean | null>(null);
  const [attempt, setAttempt] = useState(0);

  const [prepared, setPrepared] = useState<PreparedInvoice | null>(null);
  const [failure, setFailure] = useState<InvoiceFailure | null>(null);
  const [actionError, setActionError] = useState("");
  const [actionNotice, setActionNotice] = useState("");
  const [exporting, setExporting] = useState(false);

  const exportLock = useRef(false);
  const mounted = useRef(false);

  const scope = JSON.stringify([
    id,
    userId,
    businessId,
    authorized,
    mode,
    online,
    attempt,
  ]);

  const allowed =
    validId &&
    authorized &&
    Boolean(userId && businessId) &&
    mode === "online" &&
    online === true;

  const isCurrentWorkspace = useCallback((): boolean => {
    const auth = useAuthStore.getState();

    return (
      validId &&
      Boolean(userId && businessId) &&
      auth.isAuthenticated &&
      auth.user?.isActive === true &&
      auth.user.id === userId &&
      auth.user.currentBusiness === businessId &&
      useOfflineSessionStore.getState().mode === "online" &&
      typeof navigator !== "undefined" &&
      navigator.onLine
    );
  }, [validId, userId, businessId]);

  /* Detect native Android and network state. */
  useEffect(() => {
    mounted.current = true;
    setNative(Capacitor.isNativePlatform());

    const updateNetwork = () => setOnline(navigator.onLine);

    updateNetwork();
    window.addEventListener("online", updateNetwork);
    window.addEventListener("offline", updateNetwork);

    return () => {
      mounted.current = false;
      window.removeEventListener("online", updateNetwork);
      window.removeEventListener("offline", updateNetwork);
    };
  }, []);

  /* Load the verified sale and settings, then prepare a single PDF. */
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | null = null;

    setPrepared(null);
    setFailure(null);
    setActionError("");
    setActionNotice("");

    if (allowed && native !== null) {
      const stillCurrent = (): boolean =>
        !controller.signal.aborted && isCurrentWorkspace();

      async function prepareInvoice() {
        try {
          if (!stillCurrent()) return;

          const [response, settings] = await Promise.all([
            api.get<{ success: boolean; data: Sale }>(`/sales/${id}`, {
              signal: controller.signal,
            }),
            fetchSettings(controller.signal),
          ]);

          if (!stillCurrent()) return;

          const sale = response.data?.data;

          if (
            !response.data?.success ||
            !sale ||
            String(sale._id).toLowerCase() !== id
          ) {
            throw new Error("Invoice could not be verified.");
          }

          const blob = await generateSalePDF(
            sale,
            settings.business,
            settings.invoice,
            settings.tax,
          );

          await verifyPdf(blob);

          if (!stillCurrent()) return;

          objectUrl = URL.createObjectURL(blob);

          const filename =
            (String(sale.invoiceNo || "")
              .replace(/[^a-zA-Z0-9_-]/g, "_")
              .slice(0, 100) || id) + ".pdf";

          setPrepared({
            scope,
            sale,
            settings,
            blob,
            url: objectUrl,
            filename,
          });
        } catch (error) {
          if (!stillCurrent()) return;

          setFailure({
            scope,
            message: messageFrom(error, "Unable to prepare invoice."),
          });
        }
      }

      void prepareInvoice();
    }

    /* Cancel stale HTTP requests and revoke the owned preview URL. */
    return () => {
      controller.abort();

      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [allowed, id, native, scope, isCurrentWorkspace]);

  const invoice = allowed && prepared?.scope === scope ? prepared : null;

  const error = failure?.scope === scope ? failure.message : null;

  const initializing = online === null || native === null;
  const loading = allowed && !invoice && !error;

  const goBack = () => {
    router.replace(
      validId ? `/sales/view?id=${encodeURIComponent(id)}` : "/sales",
    );
  };

  /* Browser opens its own PDF viewer; Android uses the native share sheet. */
  function openBrowserPdf() {
    if (!invoice || exportLock.current || !isCurrentWorkspace()) return;

    const link = document.createElement("a");
    link.href = invoice.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";

    document.body.appendChild(link);
    try {
      link.click();
    } finally {
      link.remove();
    }
  }

  /* Save/share the already generated PDF, without navigation or reloading. */
  async function exportInvoice(action: "download" | "share") {
    if (!invoice || exportLock.current || !isCurrentWorkspace()) return;

    exportLock.current = true;
    setExporting(true);
    setActionError("");
    setActionNotice("");

    try {
      if (native) {
        await saveOrSharePdf(invoice.blob, invoice.filename);
        return;
      }

      if (action === "share") {
        const file = new File([invoice.blob], invoice.filename, {
          type: "application/pdf",
        });
        const data: ShareData = {
          title: `Invoice ${invoice.sale.invoiceNo}`,
          files: [file],
        };

        if (
          typeof navigator.share === "function" &&
          typeof navigator.canShare === "function" &&
          navigator.canShare(data)
        ) {
          await navigator.share(data);
          return;
        }
      }

      await saveOrSharePdf(invoice.blob, invoice.filename);

      if (action === "share" && mounted.current && isCurrentWorkspace()) {
        setActionNotice(
          "PDF downloaded. Attach it manually in WhatsApp or another app.",
        );
      }
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return;

      if (mounted.current && isCurrentWorkspace()) {
        setActionError(messageFrom(error, "Unable to export the invoice."));
      }
    } finally {
      exportLock.current = false;
      if (mounted.current) setExporting(false);
    }
  }

  /* Loading state */
  if (initializing || loading) {
    return (
      <main className="flex min-h-[60vh] flex-col items-center justify-center bg-slate-50 px-5 text-center dark:bg-background">
        <Loader2 className="h-9 w-9 animate-spin text-violet-600" />
        <h2 className="mt-5 text-lg font-bold">Preparing Invoice</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Verifying sale and generating the A4 PDF…
        </p>
        <Button
          type="button"
          variant="outline"
          onClick={goBack}
          className="mt-5 rounded-xl"
        >
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back to sale
        </Button>
      </main>
    );
  }

  /* Never display or export an unverified workspace's invoice. */
  if (!invoice) {
    const explanation = !validId
      ? "Invalid invoice ID."
      : !authorized || !userId || !businessId
        ? "Your business access could not be verified."
        : !allowed
          ? "Connect to the internet and verify your business before printing."
          : error || "Unable to prepare the invoice.";

    return (
      <main className="flex min-h-[60vh] flex-col items-center justify-center bg-slate-50 px-5 text-center dark:bg-background">
        <h2 className="text-xl font-bold">Invoice unavailable</h2>
        <p role="alert" className="mt-2 max-w-sm text-sm text-muted-foreground">
          {explanation}
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Button type="button" variant="outline" onClick={goBack}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            Go back
          </Button>
          {allowed && (
            <Button
              type="button"
              onClick={() => setAttempt((value) => value + 1)}
            >
              Try again
            </Button>
          )}
        </div>
      </main>
    );
  }

  const { sale, settings } = invoice;
  const currency = settings.tax.currencySymbol || "₹";

  return (
    <main className="min-h-screen bg-slate-100 dark:bg-background">
      <header className="border-b bg-background">
        <div className="mx-auto max-w-[1100px] space-y-3 px-4 py-4">
          <div className="flex items-center gap-3">
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Back to sale"
              onClick={goBack}
              className="shrink-0 rounded-xl"
            >
              <ArrowLeft className="h-5 w-5" />
            </Button>
            <div className="min-w-0">
              <h1 className="text-base font-bold">Invoice Preview</h1>
              <p className="truncate text-xs text-muted-foreground">
                {sale.invoiceNo}
              </p>
            </div>
          </div>
          {native ? (
            <Button
              type="button"
              disabled={exporting}
              onClick={() => void exportInvoice("share")}
              className="w-full rounded-xl bg-violet-600 font-bold text-white hover:bg-violet-700"
            >
              {exporting ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Printer className="mr-2 h-4 w-4" />
              )}
              {exporting ? "Preparing PDF…" : "Print / share PDF"}
            </Button>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={exporting}
                onClick={() => void exportInvoice("share")}
              >
                <Share2 className="mr-1 h-4 w-4" />
                Share
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={exporting}
                onClick={() => void exportInvoice("download")}
              >
                <Download className="mr-1 h-4 w-4" />
                PDF
              </Button>
              <Button
                type="button"
                disabled={exporting}
                onClick={openBrowserPdf}
                className="bg-violet-600 text-white hover:bg-violet-700"
              >
                <Printer className="mr-1 h-4 w-4" />
                Print
              </Button>
            </div>
          )}
        </div>
      </header>

      <div className="mx-auto max-w-[1100px] space-y-4 px-4 py-5">
        <div
          role="status"
          className="flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-800"
        >
          <CheckCircle2 className="h-5 w-5 shrink-0" />
          <div className="text-sm">
            <p className="font-bold">Invoice ready</p>
            <p className="text-xs">A4 PDF generated successfully</p>
          </div>
        </div>

        {actionError && (
          <p
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
          >
            {actionError}
          </p>
        )}
        {actionNotice && (
          <p role="status" className="rounded-xl border bg-card p-3 text-sm">
            {actionNotice}
          </p>
        )}

        <section className="overflow-hidden rounded-3xl border bg-card shadow-sm">
          {native ? (
            <div className="space-y-4 p-5">
              <h2 className="text-lg font-bold">
                {settings.business.name || "Business invoice"}
              </h2>
              <dl className="space-y-3 text-sm">
                <div className="flex flex-wrap justify-between gap-2">
                  <dt className="text-muted-foreground">Invoice</dt>
                  <dd className="font-semibold">{sale.invoiceNo}</dd>
                </div>
                <div className="flex flex-wrap justify-between gap-2">
                  <dt className="text-muted-foreground">Date</dt>
                  <dd>
                    {new Date(sale.saleDate).toLocaleDateString("en-IN", {
                      timeZone: "Asia/Kolkata",
                    })}
                  </dd>
                </div>
                <div className="flex flex-wrap justify-between gap-2 border-t pt-3 text-base">
                  <dt className="font-semibold">Total</dt>
                  <dd className="font-black">
                    {currency}
                    {sale.grandTotal.toLocaleString("en-IN", {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </dd>
                </div>
              </dl>
              <p className="text-sm text-muted-foreground">
                Tap Print / share PDF and select an installed PDF, printing or
                messaging app (such as WhatsApp).
              </p>
            </div>
          ) : (
            <iframe
              src={invoice.url}
              title={`Invoice ${sale.invoiceNo}`}
              className="h-[calc(100vh-210px)] min-h-[500px] w-full border-0"
            />
          )}
        </section>
      </div>
    </main>
  );
}
