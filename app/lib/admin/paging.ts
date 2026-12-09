// Page-by-page lists for the admin screens.
//
// A list API pages only when the request carries ?page=N, so older callers that
// expect the whole (capped) list keep working unchanged. Pages count from 1.

export const PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

export interface PageRequest {
  page: number;
  limit: number;
  offset: number;
}

/** Reads ?page= and ?per= from a request; null when the caller did not ask for pages. */
export function readPage(searchParams: URLSearchParams): PageRequest | null {
  const raw = searchParams.get('page');
  if (raw === null) return null;
  const page = Math.max(1, Math.floor(Number(raw)) || 1);
  const per = Math.floor(Number(searchParams.get('per')));
  const limit = per > 0 ? Math.min(per, MAX_PAGE_SIZE) : PAGE_SIZE;
  return { page, limit, offset: (page - 1) * limit };
}

/** What a paged response carries besides its rows. */
export function pageInfo(req: PageRequest, total: number) {
  return { page: req.page, per: req.limit, total, pages: Math.max(1, Math.ceil(total / req.limit)) };
}

export type PageInfo = ReturnType<typeof pageInfo>;

/** ` LIMIT n OFFSET m` to append to a query. Both are whole numbers made by readPage, never raw input. */
export const limitSql = (req: PageRequest) => ` LIMIT ${req.limit} OFFSET ${req.offset}`;
