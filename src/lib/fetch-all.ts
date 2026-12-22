type Page<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;

/**
 * Reads every row, 1,000 at a time (the Supabase limit). The page function must
 * order by id and start after the given id: unlike an offset, that cannot
 * repeat or skip a row when someone clocks in between two pages.
 */
export async function fetchAll<T extends { id: string }>(
  page: (afterId: string | null, limit: number) => Page<T>,
): Promise<T[]> {
  const limit = 1000;
  const rows: T[] = [];
  for (;;) {
    const { data, error } = await page(rows.at(-1)?.id ?? null, limit);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < limit) return rows;
  }
}
