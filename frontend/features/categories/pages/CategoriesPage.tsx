"use client";

import { useState, useEffect } from "react";
import { Capacitor } from "@capacitor/core";
import { useOfflineSessionStore } from "@/features/auth/store/offline-session.store";
import { captureScope, store, type Entry } from "@/libs/offline/v2/store";
import { offlineDraftsEnabled } from "@/libs/offline/v2/engine";
import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";

import PageContainer from "@/features/shared/ui/layout/PageContainer";
import PageHeader from "@/features/shared/ui/layout/PageHeader";

import CategoryTabs from "../shared/components/CategoryTabs";

import CategoryPage from "../category/pages/CategoryPage";
import SubCategoryPage from "../sub-category/pages/SubCategoryPage";

import { Button } from "@/components/ui/button";

export default function CategoriesPage() {
  const router = useRouter();

  const [tab, setTab] = useState<"CATEGORY" | "SUB_CATEGORY">("CATEGORY");

  const isCategory = tab === "CATEGORY";
  const mode = useOfflineSessionStore((s) => s.mode);
  const [drafts, setDrafts] = useState<Entry[]>([]);
  const [stamp, setStamp] = useState<string | null>(null);
  const [issue, setIssue] = useState("");
  useEffect(() => {
    if (mode !== "offline" || !Capacitor.isNativePlatform()) return;
    let live = true;
    const refresh = async () => {
      try {
        const scope = captureScope(),
          view = await store.taxonomy(scope, tab),
          queue = await store.list(scope);
        if (live) {
          setDrafts(queue.filter((x) => x.change.entity === tab));
          setStamp(view.completedAt);
          setIssue("");
        }
      } catch (e) {
        if (live) {
          setDrafts([]);
          setStamp(null);
          setIssue(e instanceof Error ? e.message : "Snapshot unavailable.");
        }
      }
    };
    void refresh();
    window.addEventListener("onehub:taxonomy-draft", refresh);
    return () => {
      live = false;
      window.removeEventListener("onehub:taxonomy-draft", refresh);
    };
  }, [mode, tab]);

  return (
    <PageContainer className="space-y-4 pb-24">
      <PageHeader
        title={isCategory ? "Categories" : "Sub Categories"}
        description={
          isCategory
            ? "Organize your products into categories."
            : "Organize your products into sub categories."
        }
        action={
          <Button
            className="h-11 rounded-xl bg-gradient-to-r from-slate-900 to-slate-700 px-5 shadow-lg transition-all hover:scale-105 hover:shadow-xl"
            onClick={() =>
              router.push(
                isCategory ? "/categories/new" : "/categories/sub-category/new",
              )
            }
          >
            <Plus className="mr-2 h-4 w-4" />

            {isCategory ? "Add Category" : "Add Sub Category"}
          </Button>
        }
      />

      {mode === "offline" && (
        <section className="space-y-2 rounded-xl border bg-card p-3 text-sm">
          <p className="font-medium">
            {stamp
              ? "Downloaded: " + new Date(stamp).toLocaleString()
              : "No usable snapshot"}
          </p>
          {issue && <p className="text-red-600">{issue}</p>}
          <p>
            Product counts are not included in taxonomy snapshots.
            Unsynchronized drafts do not change the displayed records.
          </p>
          {!offlineDraftsEnabled() && (
            <p>Draft entry is disabled for this build.</p>
          )}
          <p className="font-medium">Local draft ledger ({drafts.length})</p>
          {drafts.map((x) => (
            <p key={x.change.id} className="break-words border-t pt-1">
              {x.change.operation} · {x.state} ·{" "}
              {String(
                x.change.data.name ??
                  (x.change.data.patch as Record<string, unknown> | undefined)
                    ?.name ??
                  x.change.data.serverId ??
                  x.change.id,
              )}
            </p>
          ))}
          <Button variant="outline" onClick={() => router.push("/dashboard")}>
            Review offline queue
          </Button>
        </section>
      )}
      <CategoryTabs value={tab} onChange={setTab} />

      {isCategory ? <CategoryPage /> : <SubCategoryPage />}
    </PageContainer>
  );
}
