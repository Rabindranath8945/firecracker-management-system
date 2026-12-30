// Read all pages only for screens whose public contract is an unpaginated list.
export async function collectPages<T>(
  read: (page: number) => Promise<{ items: T[]; totalPages: number }>,
): Promise<T[]> {
  const items: T[] = [];
  for (let page = 1; page <= 1000; page++) {
    const data = await read(page);
    if (
      !Array.isArray(data.items) ||
      !Number.isSafeInteger(data.totalPages) ||
      data.totalPages < 0
    )
      throw new Error("Invalid paginated API response.");
    items.push(...data.items);
    if (page >= data.totalPages) return items;
    if (data.items.length === 0)
      throw new Error("Inconsistent pagination. Retry.");
  }
  throw new Error("Too many records; use a paginated view.");
}
