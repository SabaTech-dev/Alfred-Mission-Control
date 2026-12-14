import { describe, expect, it } from "vitest";

import { MAX_PAGE_LIMIT, paginate, parsePaginationParams } from "./api-pagination";

describe("api-pagination", () => {
  it("parses defaults when no params present", () => {
    const params = parsePaginationParams(new URL("https://x.test/api"));
    expect(params).toEqual({ page: 1, limit: 50, offset: 0 });
  });

  it("honors page and limit params", () => {
    const params = parsePaginationParams(new URL("https://x.test/api?page=3&limit=25"));
    expect(params).toEqual({ page: 3, limit: 25, offset: 50 });
  });

  it("clamps invalid values", () => {
    const params = parsePaginationParams(new URL("https://x.test/api?page=-2&limit=99999"));
    expect(params.page).toBe(1);
    expect(params.limit).toBe(MAX_PAGE_LIMIT);
  });

  it("supports route-specific defaults", () => {
    const params = parsePaginationParams(new URL("https://x.test/api"), { limit: 100 });
    expect(params.limit).toBe(100);
  });

  it("paginates arrays and reports totals", () => {
    const items = Array.from({ length: 120 }, (_, i) => i);
    const result = paginate(items, { page: 2, limit: 50, offset: 50 });
    expect(result.items).toEqual(items.slice(50, 100));
    expect(result.pagination).toEqual({ page: 2, limit: 50, total: 120, totalPages: 3 });
  });

  it("returns empty items beyond last page with at least 1 totalPages", () => {
    const result = paginate([1, 2, 3], { page: 5, limit: 50, offset: 200 });
    expect(result.items).toEqual([]);
    expect(result.pagination.totalPages).toBe(1);
  });
});
