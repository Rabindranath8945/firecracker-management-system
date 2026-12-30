import api from "@/lib/api";
export async function getSection<T>(section: string): Promise<T> {
  const r = await api.get<{ data: Record<string, T> }>("/settings");
  const data = r.data.data[section];
  if (!data || typeof data !== "object")
    throw new Error("Settings section missing.");
  return data;
}
export async function updateSection<T>(
  section: string,
  path: string,
  payload: T,
): Promise<T> {
  const r = await api.patch<{ data: Record<string, T> }>(
    `/settings/${path}`,
    payload,
  );
  const data = r.data.data[section];
  if (!data || typeof data !== "object")
    throw new Error("Settings update not confirmed.");
  return data;
}
