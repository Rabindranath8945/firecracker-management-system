"use client";

import { useState, useRef } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import {
  ArrowLeft,
  Building2,
  CheckCircle2,
  ChevronRight,
  Clock3,
  Loader2,
  MapPin,
  Phone,
  QrCode,
  Search,
  Send,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { useBusiness } from "@/features/business/hooks/useBusiness";
import { useJoinRequest } from "@/features/join-request/hooks/useJoinRequest";

import type { BusinessSearchResult } from "@/features/business/types/business.types";

export default function JoinBusinessSearchPage() {
  const router = useRouter();

  const { searchBusiness } = useBusiness();
  const { createRequest } = useJoinRequest();

  const [search, setSearch] = useState("");

  const [businesses, setBusinesses] = useState<BusinessSearchResult[]>([]);

  const [business, setBusiness] = useState<BusinessSearchResult | null>(null);

  const [searching, setSearching] = useState(false);
  const [joining, setJoining] = useState(false);
  const [requestSent, setRequestSent] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);

  const busyRef = useRef(false);

  const loading = searching || joining;

  /* ------------------------------------------------------------------ */
  /* Search Business                                                     */
  /* ------------------------------------------------------------------ */

  const handleSearch = async () => {
    if (busyRef.current || requestSent) return;

    const query = search.trim();

    if (query.length < 2) {
      toast.error("Enter at least 2 characters.");
      return;
    }

    try {
      busyRef.current = true;

      setSearching(true);
      setHasSearched(false);

      setBusiness(null);
      setBusinesses([]);

      const result = await searchBusiness(query);

      setBusinesses(result);
      setHasSearched(true);

      if (result.length === 0) {
        toast.info("No matching business found.");
        return;
      }

      if (result.length === 1) {
        setBusiness(result[0] ?? null);
      }
    } catch (error) {
      console.error("Business search failed:", error);

      toast.error("Unable to search. Please try again.");
    } finally {
      setSearching(false);
      busyRef.current = false;
    }
  };

  /* ------------------------------------------------------------------ */
  /* Join Business                                                       */
  /* ------------------------------------------------------------------ */

  const handleJoinRequest = async () => {
    if (!business) {
      toast.error("Please select a business.");
      return;
    }

    if (busyRef.current || requestSent) return;

    try {
      busyRef.current = true;

      setJoining(true);

      await createRequest({
        businessId: business.businessId,
      });

      setRequestSent(true);

      toast.success("Join request sent successfully.");
    } catch (error) {
      console.error("Join request failed:", error);

      toast.error("Unable to send join request.");
    } finally {
      setJoining(false);
      busyRef.current = false;
    }
  };

  /* ------------------------------------------------------------------ */
  /* QR Scanner                                                          */
  /* ------------------------------------------------------------------ */

  const handleScanQr = () => {
    toast.info("QR Scanner coming soon.");
  };

  /* ------------------------------------------------------------------ */
  /* Search Input                                                        */
  /* ------------------------------------------------------------------ */

  const handleSearchChange = (value: string) => {
    setSearch(value);

    setBusiness(null);
    setBusinesses([]);
    setHasSearched(false);
  };

  /* ------------------------------------------------------------------ */
  /* UI                                                                  */
  /* ------------------------------------------------------------------ */

  return (
    <main className="relative flex min-h-screen flex-col overflow-hidden bg-white">
      {/* Background */}

      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -right-28 -top-20 h-72 w-72 rotate-12 rounded-[80px] bg-sky-100/70 blur-sm" />

        <div className="absolute -bottom-24 -left-24 h-72 w-72 -rotate-12 rounded-[80px] bg-sky-100/70 blur-sm" />
      </div>

      {/* Back Button */}

      <button
        type="button"
        aria-label="Go back"
        disabled={loading}
        onClick={() => router.back()}
        className="relative z-10 ml-6 mt-8 flex h-11 w-11 items-center justify-center rounded-full border border-slate-200 bg-white disabled:opacity-50"
      >
        <ArrowLeft className="h-5 w-5 text-slate-700" />
      </button>

      {/* Content */}

      <div className="relative z-10 mx-auto flex w-full max-w-md flex-1 flex-col px-6">
        {/* Logo */}

        <div className="mt-2 flex flex-col items-center">
          <Image
            src="/onehub.png"
            alt="OneHub ERP"
            width={150}
            height={150}
            priority
          />

          <h1 className="mt-6 text-center text-3xl font-bold text-slate-900">
            {requestSent ? "Request Sent" : "Find your Business"}
          </h1>

          <p className="mt-3 text-center text-sm leading-6 text-slate-500">
            {requestSent
              ? "Your request is waiting for owner approval."
              : "Search using a Business ID or Business Name."}
          </p>
        </div>

        {/* Request Success */}

        {requestSent && business ? (
          <div className="mt-10 space-y-6">
            <div className="rounded-3xl border border-emerald-100 bg-emerald-50 p-6 text-center">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100">
                <CheckCircle2 className="h-9 w-9 text-emerald-600" />
              </div>

              <h2 className="mt-4 text-xl font-bold text-slate-900">
                Request submitted
              </h2>

              <p className="mt-2 font-medium text-slate-700">{business.name}</p>

              <p className="text-sm text-slate-500">{business.businessId}</p>

              <div className="mt-5 inline-flex items-center gap-2 rounded-full bg-amber-100 px-4 py-2 text-sm font-medium text-amber-700">
                <Clock3 className="h-4 w-4" />
                Approval Pending
              </div>
            </div>

            <Button
              className="h-14 w-full rounded-2xl"
              onClick={() => router.replace("/login")}
            >
              Back to Login
            </Button>
          </div>
        ) : (
          <>
            {/* Search Form */}

            <form
              className="mt-10 space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                void handleSearch();
              }}
            >
              <Input
                placeholder="Business ID or Business Name"
                value={search}
                disabled={loading}
                maxLength={100}
                onChange={(event) => handleSearchChange(event.target.value)}
                className="h-14 rounded-2xl bg-white"
              />

              <Button
                type="submit"
                disabled={loading || search.trim().length < 2}
                className="h-14 w-full rounded-2xl text-base"
              >
                {searching ? (
                  <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                ) : (
                  <Search className="mr-2 h-5 w-5" />
                )}

                {searching ? "Searching..." : "Search Business"}
              </Button>
            </form>

            {/* Divider */}

            <div className="my-8 flex items-center">
              <div className="h-px flex-1 bg-slate-200" />

              <span className="mx-4 text-sm text-slate-400">OR</span>

              <div className="h-px flex-1 bg-slate-200" />
            </div>

            {/* QR Scanner */}

            <Button
              type="button"
              variant="outline"
              disabled={loading}
              className="h-14 rounded-2xl border-sky-200"
              onClick={handleScanQr}
            >
              <QrCode className="mr-2 h-5 w-5 text-sky-600" />
              Scan Business QR
            </Button>

            {/* Empty Search State */}

            {hasSearched && businesses.length === 0 && (
              <div className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 text-center">
                <Building2 className="mx-auto h-10 w-10 text-slate-300" />

                <h3 className="mt-3 font-semibold text-slate-900">
                  No business found
                </h3>

                <p className="mt-1 text-sm text-slate-500">
                  Check the business name or ID and try again.
                </p>
              </div>
            )}

            {/* Multiple Search Results */}

            {businesses.length > 1 && (
              <div className="mt-8 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold text-slate-900">
                    Select Business
                  </h3>

                  <span className="text-xs text-slate-500">
                    {businesses.length} found
                  </span>
                </div>

                {businesses.map((item) => {
                  const selected = business?.id === item.id;

                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={loading}
                      aria-pressed={selected}
                      onClick={() => setBusiness(item)}
                      className={`flex w-full items-center gap-3 rounded-2xl border p-4 text-left transition-colors ${
                        selected
                          ? "border-sky-500 bg-sky-50"
                          : "border-slate-200 bg-white"
                      }`}
                    >
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-sky-100">
                        <Building2 className="h-6 w-6 text-sky-600" />
                      </div>

                      <div className="min-w-0 flex-1">
                        <h3 className="truncate font-semibold text-slate-900">
                          {item.name}
                        </h3>

                        <p className="text-sm text-slate-500">
                          {item.businessId}
                        </p>
                      </div>

                      {selected ? (
                        <CheckCircle2 className="h-5 w-5 shrink-0 text-sky-600" />
                      ) : (
                        <ChevronRight className="h-5 w-5 shrink-0 text-slate-400" />
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Selected Business */}

            {business && (
              <div className="mt-8 rounded-3xl border border-sky-100 bg-sky-50 p-5">
                <div className="flex items-center gap-4">
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-sky-100">
                    <Building2 className="h-7 w-7 text-sky-600" />
                  </div>

                  <div className="min-w-0">
                    <p className="text-xs text-slate-500">Selected Business</p>

                    <h2 className="break-words text-xl font-bold text-slate-900">
                      {business.name}
                    </h2>

                    <p className="mt-1 text-sm font-medium text-sky-700">
                      {business.businessId}
                    </p>
                  </div>
                </div>

                <div className="my-5 h-px bg-sky-100" />

                {/* Business Details */}

                <div className="space-y-4">
                  <div className="flex items-start gap-3">
                    <Phone className="mt-1 h-4 w-4 shrink-0 text-slate-400" />

                    <div>
                      <p className="text-xs text-slate-500">Phone</p>

                      <p className="text-sm text-slate-700">
                        {business.phone || "Not provided"}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-3">
                    <MapPin className="mt-1 h-4 w-4 shrink-0 text-slate-400" />

                    <div>
                      <p className="text-xs text-slate-500">Address</p>

                      <p className="break-words text-sm text-slate-700">
                        {business.address || "Not provided"}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Join Button */}

                <Button
                  type="button"
                  disabled={loading}
                  onClick={handleJoinRequest}
                  className="mt-6 h-14 w-full rounded-2xl text-base"
                >
                  {joining ? (
                    <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                  ) : (
                    <Send className="mr-2 h-5 w-5" />
                  )}

                  {joining ? "Sending Request..." : "Send Join Request"}
                </Button>
              </div>
            )}

            {/* Joining Instructions */}

            <div className="mt-8 rounded-3xl border border-sky-100 bg-sky-50/60 p-5">
              <h3 className="font-semibold text-slate-900">How do I join?</h3>

              <ul className="mt-3 space-y-2 text-sm leading-6 text-slate-600">
                <li>• Ask your owner for the Business ID.</li>
                <li>• Search and select the correct business.</li>
                <li>• Send a join request.</li>
                <li>• Wait for owner approval.</li>
              </ul>
            </div>
          </>
        )}

        <div className="flex-1" />

        {/* Footer */}

        <footer className="py-8 text-center">
          <p className="text-sm text-slate-500">Version 1.0.0</p>

          <p className="mt-2 text-xs text-slate-500">
            Developed by{" "}
            <span className="font-semibold text-sky-600">
              Mahendra Tech Solutions
            </span>
          </p>
        </footer>
      </div>
    </main>
  );
}
