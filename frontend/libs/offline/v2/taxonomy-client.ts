import { useOfflineSessionStore } from "@/features/auth/store/offline-session.store";
import type { Category } from "@/features/categories/category/types/category";
import type { SubCategory } from "@/features/categories/sub-category/types/sub-category";
import { captureScope, store } from "./store";
import { stageChange } from "./engine";
import { prepareTaxonomy, type TaxonomyEntity } from "./taxonomy";
import type { Operation, RecordSnapshot, JsonObject } from "./protocol";
export function taxonomyOfflineMode() {
  return (
    useOfflineSessionStore.getState().mode === "offline" ||
    (typeof navigator !== "undefined" && !navigator.onLine)
  );
}
const text = (v: unknown) => (typeof v === "string" ? v : "");
function base(r: RecordSnapshot, at: string) {
  if (
    typeof r.fields.name !== "string" ||
    typeof r.fields.isActive !== "boolean"
  )
    throw new Error("Invalid cached taxonomy record.");
  return {
    name: r.fields.name,
    description: text(r.fields.description),
    isActive: r.fields.isActive,
    createdAt: "",
    updatedAt: "",
    snapshotRevision: r.revision,
    snapshotAt: at,
  };
}
export async function readCategories(): Promise<Category[]> {
  const view = await store.taxonomy(captureScope(), "CATEGORY");
  return view.records
    .map((r) => ({
      ...base(r, view.completedAt),
      id: r.serverId,
      categoryCode: text(r.fields.categoryCode),
      image: text(r.fields.image),
      productCount: 0,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
export async function readSubCategories(): Promise<SubCategory[]> {
  const view = await store.taxonomy(captureScope(), "SUB_CATEGORY");
  return view.records
    .map((r) => {
      const parent = view.categories.find(
        (p) => p.serverId === r.fields.category,
      );
      return {
        ...base(r, view.completedAt),
        _id: r.serverId,
        subCategoryCode: text(r.fields.subCategoryCode),
        category: parent
          ? { _id: parent.serverId, name: text(parent.fields.name) }
          : text(r.fields.category),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}
export async function saveTaxonomyDraft(
  e: TaxonomyEntity,
  op: Operation,
  raw: JsonObject = {},
  id?: string,
  revision?: string,
) {
  if (!taxonomyOfflineMode())
    throw new Error("Offline mode has changed; reopen the form.");
  const data = prepareTaxonomy(e, op, raw, id, revision);
  const change = await stageChange(captureScope(), e, op, data);
  window.dispatchEvent(new Event("onehub:taxonomy-draft"));
  return change;
}
