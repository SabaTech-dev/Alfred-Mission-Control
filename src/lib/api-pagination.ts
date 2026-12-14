/**
 * Shared API pagination helpers.
 *
 * Contract (documented for /api/pipeline, /api/cron, /api/learning, /api/skills):
 * - `page`  (1-based, default 1)
 * - `limit` (items per page, default per-route, max MAX_LIMIT)
 * - `search`(optional substring filter, route decides which fields match)
 * - Response pagination block: { page, limit, total, totalPages }
 */
export const MAX_PAGE_LIMIT = 500;

export interface PaginationParams {
  page: number;
  limit: number;
  offset: number;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export function parsePaginationParams(
  url: URL,
  defaults?: { page?: number; limit?: number },
): PaginationParams {
  const page = Math.max(1, Number(url.searchParams.get("page")) || defaults?.page || 1);
  const rawLimit = Number(url.searchParams.get("limit")) || defaults?.limit || 50;
  const limit = Math.min(MAX_PAGE_LIMIT, Math.max(1, rawLimit));
  return { page, limit, offset: (page - 1) * limit };
}

export function paginate<T>(items: T[], params: PaginationParams): {
  items: T[];
  pagination: PaginationMeta;
} {
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / params.limit));
  return {
    items: items.slice(params.offset, params.offset + params.limit),
    pagination: { page: params.page, limit: params.limit, total, totalPages },
  };
}
