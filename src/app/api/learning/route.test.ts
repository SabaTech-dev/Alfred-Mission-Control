import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  existsSync: vi.fn(),
  readFileSync: vi.fn(),
}));

vi.mock("fs", () => ({
  ...mocked,
  __esModule: true,
  default: mocked,
}));

let GET: typeof import("./route").GET;

const LEARNINGS = "### REGLA DE ORO (2026-12-01) Always verify\n\nBody text\n";
const ERRORS = "## [ERR-1] Broken thing\n\nStatus: open\n\nDetails\n";
const FR = "## First request\n\nbody\n";

describe("Learning API cache + pagination", () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    ({ GET } = await import("./route"));
    mocked.existsSync.mockReturnValue(true);
    mocked.readFileSync.mockImplementation((p: string) => {
      if (String(p).includes("LEARNINGS")) return LEARNINGS;
      if (String(p).includes("ERRORS")) return ERRORS;
      if (String(p).includes("FEATURE_REQUESTS")) return FR;
      return "# Radar\n\n## 🔵 Active area\n";
    });
  });

  it("legacy default returns full shape", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.learnings).toHaveLength(1);
    expect(json.errors).toHaveLength(1);
    expect(json.features).toHaveLength(1);
    expect(json.stats.learnings.total).toBe(1);
  });

  it("paginates learnings when page/limit provided", async () => {
    const res = await GET(new Request("http://localhost/api/learning?page=1&limit=1"));
    const json = await res.json();
    expect(json.learnings).toHaveLength(1);
    expect(json.pagination).toEqual({ page: 1, limit: 1, total: 1, totalPages: 1 });
  });

  it("caches file reads across requests (short TTL)", async () => {
    await GET();
    await GET();
    expect(mocked.readFileSync).toHaveBeenCalledTimes(4);
  });
});
