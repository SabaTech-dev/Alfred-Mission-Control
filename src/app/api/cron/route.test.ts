import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  existsSync: vi.fn(),
  readFileSync: vi.fn(),
  safeExecFile: vi.fn(),
}));

vi.mock("fs", () => ({
  ...mocked,
  __esModule: true,
  default: mocked,
}));

vi.mock("@/lib/openclaw-bin", () => ({ OPENCLAW_BIN: "openclaw" }));
vi.mock("@/lib/safe-exec", () => ({
  safeExecFile: mocked.safeExecFile,
  isValidId: vi.fn(() => true),
  isValidCronAction: vi.fn(() => true),
}));
vi.mock("@/lib/api-validation", () => ({
  validateBody: vi.fn(() => ({ success: false, error: { json: async () => ({}) } })),
  CreateCronJobSchema: {},
  UpdateCronJobSchema: {},
}));

let GET: typeof import("./route").GET;

const JOB = {
  id: "job-1",
  name: "Test job",
  schedule: { kind: "cron", expr: "0 6 * * *" },
  enabled: true,
  payload: { message: "hello" },
};

function req(url: string): Request {
  return new Request(url);
}

describe("Cron API pagination + cache", () => {
  beforeEach(async () => {
    vi.resetModules();
    ({ GET } = await import("./route"));
    vi.clearAllMocks();
    mocked.existsSync.mockReturnValue(true);
    mocked.readFileSync.mockReturnValue(JSON.stringify({ jobs: [JOB] }));
    mocked.safeExecFile.mockReturnValue({ status: 0, stdout: "" });
  });

  it("legacy default returns plain array", async () => {
    // @ts-expect-error route accepts NextRequest, plain Request is compatible
    const res = await GET(req("http://localhost/api/cron"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(Array.isArray(json)).toBe(true);
    expect(json[0].id).toBe("job-1");
    expect(json[0].schedule).toBe("0 6 * * *");
  });

  it("returns {jobs, pagination} when page/limit provided", async () => {
    mocked.readFileSync.mockReturnValue(
      JSON.stringify({ jobs: Array.from({ length: 7 }, (_, i) => ({ ...JOB, id: `job-${i}` })) }),
    );
    // @ts-expect-error compatible request
    const res = await GET(req("http://localhost/api/cron?page=2&limit=3"));
    const json = await res.json();
    expect(Array.isArray(json)).toBe(false);
    expect(json.jobs).toHaveLength(3);
    expect(json.pagination).toEqual({ page: 2, limit: 3, total: 7, totalPages: 3 });
  });

  it("caches the payload for short TTL (fs read once across two GETs)", async () => {
    // @ts-expect-error compatible request
    await GET(req("http://localhost/api/cron"));
    // @ts-expect-error compatible request
    await GET(req("http://localhost/api/cron"));
    expect(mocked.readFileSync).toHaveBeenCalledTimes(1);
  });

  it("falls back to CLI when file missing", async () => {
    mocked.existsSync.mockReturnValue(false);
    mocked.safeExecFile.mockReturnValue({
      status: 0,
      stdout: JSON.stringify({ jobs: [JOB] }),
    });
    // @ts-expect-error compatible request
    const res = await GET(req("http://localhost/api/cron"));
    const json = await res.json();
    expect(json).toHaveLength(1);
  });
});
