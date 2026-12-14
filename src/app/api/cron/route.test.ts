import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  existsSync: vi.fn(),
  readFileSync: vi.fn(),
  safeExecFile: vi.fn(),
}));

vi.mock("fs", () => ({ ...mocked, __esModule: true, default: mocked }));
vi.mock("@/lib/openclaw-bin", () => ({ OPENCLAW_BIN: "openclaw" }));
vi.mock("@/lib/safe-exec", () => ({
  safeExecFile: mocked.safeExecFile,
  isValidId: vi.fn(() => true),
  isValidCronAction: vi.fn(() => true),
}));
vi.mock("@/lib/api-validation", async () => {
  const validateBody = vi.fn(() => ({
    success: false as boolean,
    error: new Response(JSON.stringify({ error: "invalid" }), { status: 400 }),
  }));
  return {
    validateBody,
    CreateCronJobSchema: {},
    UpdateCronJobSchema: {},
  };
});
vi.mock("@/lib/cron-parser", () => ({ isValidCron: vi.fn(() => true) }));
vi.mock("@/lib/cron-args", () => ({
  buildCronAddArgs: vi.fn(() => ["cron", "add", "--name", "x"]),
  shouldSendTimezone: vi.fn(() => false),
}));

let GET: typeof import("./route").GET;
let POST: typeof import("./route").POST;
let PUT: typeof import("./route").PUT;
let DELETE: typeof import("./route").DELETE;

const JOB = {
  id: "job-1",
  name: "Test job",
  schedule: { kind: "cron", expr: "0 6 * * *" },
  enabled: true,
  payload: { message: "hello" },
};

const req = (url: string): Request => new Request(url);
const jsonReq = (url: string, body: unknown): Request =>
  new Request(url, { method: "POST", body: JSON.stringify(body) });

async function importRoute() {
  vi.resetModules();
  vi.clearAllMocks();
  const mod = await import("./route");
  GET = mod.GET;
  POST = mod.POST;
  PUT = mod.PUT;
  DELETE = mod.DELETE;
  const { validateBody } = await import("@/lib/api-validation");
  (validateBody as ReturnType<typeof vi.fn>).mockImplementation(() => ({
    success: false,
    error: new Response(JSON.stringify({ error: "invalid" }), { status: 400 }),
  }));
}

describe("Cron API pagination + cache", () => {
  beforeEach(async () => {
    await importRoute();
    mocked.existsSync.mockReturnValue(true);
    mocked.readFileSync.mockReturnValue(JSON.stringify({ jobs: [JOB] }));
    mocked.safeExecFile.mockReturnValue({ status: 0, stdout: "" });
  });

  it("legacy default returns plain array", async () => {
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
    const res = await GET(req("http://localhost/api/cron?page=2&limit=3"));
    const json = await res.json();
    expect(json.jobs).toHaveLength(3);
    expect(json.pagination).toEqual({ page: 2, limit: 3, total: 7, totalPages: 3 });
  });

  it("caches the payload for short TTL (fs read once across two GETs)", async () => {
    await GET(req("http://localhost/api/cron"));
    await GET(req("http://localhost/api/cron"));
    expect(mocked.readFileSync).toHaveBeenCalledTimes(1);
  });

  it("falls back to CLI when file missing", async () => {
    mocked.existsSync.mockReturnValue(false);
    mocked.safeExecFile.mockReturnValue({
      status: 0,
      stdout: JSON.stringify({ jobs: [JOB] }),
    });
    const res = await GET(req("http://localhost/api/cron"));
    const json = await res.json();
    expect(json).toHaveLength(1);
  });

  it("returns 500 on unexpected exception", async () => {
    mocked.readFileSync.mockImplementation(() => {
      throw new Error("boom");
    });
    mocked.safeExecFile.mockImplementation(() => {
      throw new Error("cli boom");
    });
    const res = await GET(req("http://localhost/api/cron"));
    expect(res.status).toBe(500);
  });
});

describe("Cron API mutations", () => {
  beforeEach(async () => {
    await importRoute();
    mocked.existsSync.mockReturnValue(true);
    mocked.readFileSync.mockReturnValue(JSON.stringify({ jobs: [JOB] }));
    mocked.safeExecFile.mockReturnValue({ status: 0, stdout: "{}" });
  });

  it("POST creates a job and returns success", async () => {
    const { validateBody } = await import("@/lib/api-validation");
    (validateBody as ReturnType<typeof vi.fn>).mockImplementationOnce(() => ({
      success: true,
      data: { name: "nuevo", schedule: "0 6 * * *", message: "hola" },
    }));
    mocked.safeExecFile.mockReturnValue({
      status: 0,
      stdout: JSON.stringify({ id: "new-1" }),
    });
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);
    const res = await POST(jsonReq("http://localhost/api/cron", { name: "nuevo" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(fetchMock).toHaveBeenCalled();
  });

  it("POST returns validation error for invalid body", async () => {
    const res = await POST(jsonReq("http://localhost/api/cron", {}));
    expect(res.status).toBe(400);
  });

  it("POST returns 500 when CLI fails", async () => {
    const { validateBody } = await import("@/lib/api-validation");
    (validateBody as ReturnType<typeof vi.fn>).mockImplementationOnce(() => ({
      success: true,
      data: { name: "n", schedule: "0 6 * * *", message: "m" },
    }));
    mocked.safeExecFile.mockReturnValue({ status: 1, stdout: "", stderr: "err" });
    const res = await POST(jsonReq("http://localhost/api/cron", { name: "n" }));
    expect(res.status).toBe(500);
  });

  it("PUT toggles enabled without other fields", async () => {
    const { validateBody } = await import("@/lib/api-validation");
    (validateBody as ReturnType<typeof vi.fn>).mockImplementationOnce(() => ({
      success: true,
      data: { id: "job-1", enabled: true },
    }));
    const res = await PUT(
      new Request("http://localhost/api/cron", {
        method: "PUT",
        body: JSON.stringify({ id: "job-1", enabled: true }),
      }),
    );
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.enabled).toBe(true);
  });

  it("PUT full edit passes args and returns job", async () => {
    const { validateBody } = await import("@/lib/api-validation");
    (validateBody as ReturnType<typeof vi.fn>).mockImplementationOnce(() => ({
      success: true,
      data: { id: "job-1", name: "n", schedule: "0 7 * * *", message: "m", timezone: "UTC" },
    }));
    mocked.safeExecFile.mockReturnValue({ status: 0, stdout: JSON.stringify({ id: "job-1" }) });
    const res = await PUT(
      new Request("http://localhost/api/cron", {
        method: "PUT",
        body: JSON.stringify({ id: "job-1", name: "n", schedule: "0 7 * * *" }),
      }),
    );
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.job.id).toBe("job-1");
  });

  it("PUT with invalid cron expression returns 400", async () => {
    const { validateBody } = await import("@/lib/api-validation");
    const { isValidCron } = await import("@/lib/cron-parser");
    (validateBody as ReturnType<typeof vi.fn>).mockImplementationOnce(() => ({
      success: true,
      data: { id: "job-1", schedule: "bad" },
    }));
    (isValidCron as ReturnType<typeof vi.fn>).mockReturnValueOnce(false);
    const res = await PUT(
      new Request("http://localhost/api/cron", {
        method: "PUT",
        body: JSON.stringify({ id: "job-1", schedule: "bad" }),
      }),
    );
    expect(res.status).toBe(400);
  });

  it("DELETE removes a job by id", async () => {
    const res = await DELETE(req("http://localhost/api/cron?id=job-1"));
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.deleted).toBe("job-1");
  });

  it("DELETE without id returns 400", async () => {
    const res = await DELETE(req("http://localhost/api/cron"));
    expect(res.status).toBe(400);
  });
});
