"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";

import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";

interface ProgressScreenProps {
  onComplete: () => Promise<void> | void;
}

type SetupStatus = "loading" | "success" | "error";

export default function ProgressScreen({ onComplete }: ProgressScreenProps) {
  const router = useRouter();

  const [status, setStatus] = useState<SetupStatus>("loading");

  const requestRef = useRef<Promise<void> | null>(null);

  /* ------------------------------------------------------------------ */
  /* Create Business                                                     */
  /* ------------------------------------------------------------------ */

  useEffect(() => {
    let mounted = true;

    if (!requestRef.current) {
      requestRef.current = Promise.resolve().then(onComplete);
    }

    requestRef.current
      .then(() => {
        if (mounted) {
          setStatus("success");
        }
      })
      .catch((error) => {
        console.error("Business setup failed:", error);

        if (mounted) {
          setStatus("error");
        }
      });

    return () => {
      mounted = false;
    };
  }, [onComplete]);

  /* ------------------------------------------------------------------ */
  /* UI                                                                  */
  /* ------------------------------------------------------------------ */

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-white px-6">
      {/* Background */}

      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -right-32 -top-20 h-80 w-80 rounded-[100px] bg-sky-100/70 blur-sm" />

        <div className="absolute -bottom-28 -left-28 h-80 w-80 rounded-[100px] bg-sky-100/70 blur-sm" />
      </div>

      <div className="relative z-10 w-full max-w-md">
        {/* Logo */}

        <div className="flex justify-center">
          <Image
            src="/onehub.png"
            alt="OneHub ERP"
            width={110}
            height={110}
            priority
          />
        </div>

        {/* Heading */}

        <h1 className="mt-8 text-center text-3xl font-bold text-slate-900">
          Setting up OneHub
        </h1>

        <p className="mt-3 text-center text-sm leading-6 text-slate-500">
          {status === "loading" &&
            "Please wait while we prepare your workspace."}

          {status === "success" && "Your business is ready."}

          {status === "error" && "We could not confirm your business setup."}
        </p>

        {/* Status Card */}

        <div className="mt-10 rounded-3xl border border-slate-200 bg-white p-8 text-center">
          {status === "loading" && (
            <>
              <Loader2 className="mx-auto h-12 w-12 animate-spin text-sky-600" />

              <h2 className="mt-5 font-semibold text-slate-900">
                Creating your business...
              </h2>

              <p className="mt-2 text-sm text-slate-500">
                Connecting with the server and preparing your workspace.
              </p>
            </>
          )}

          {status === "success" && (
            <>
              <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-600" />

              <h2 className="mt-5 font-semibold text-emerald-600">
                Business created successfully
              </h2>
            </>
          )}

          {status === "error" && (
            <>
              <AlertCircle className="mx-auto h-12 w-12 text-red-500" />

              <h2 className="mt-5 font-semibold text-red-600">
                Business setup could not be confirmed
              </h2>

              <p className="mt-2 text-sm text-slate-500">
                Check your business list before trying again.
              </p>

              <Button
                className="mt-6 h-12 w-full rounded-xl"
                onClick={() => router.replace("/business/select")}
              >
                Check My Businesses
              </Button>
            </>
          )}
        </div>

        <p className="mt-8 text-center text-xs text-slate-400">
          Mahendra Tech Solutions
        </p>
      </div>
    </main>
  );
}
