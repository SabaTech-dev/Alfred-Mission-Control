import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  safeExecFile: vi.fn(),
}));

vi.mock("@/lib/openclaw-bin", () => ({ OPENCLAW_BIN: "openclaw" }));
vi.mock("@/lib/safe-exec", () => ({ safeExecFile: mocked.safeExecFile }));
vi.mock("@/lib/sqlite-wrapper", () => ({ default: class { prepare() { return { all: () => [], get: () => ({ total: 0, success: 0 }) }; } close() {} } }));

let GET: typeof import("./route").GET;

const CLI = {
  sessions: [
    { key: "agent:main:subagent:abc-123", kind: "subagent", totalTokens: 10, ageMs: 1000, updatedAt: Date.now() },
  ],
};

describe("Subagents API cache", () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    ({ GET } = await import("./route"));
    mocked.safeExecFile.mockReturnValue({
      status: 0,
      stdout: JSON.stringify(CLI),
    });
  });

  it("returns subagents payload", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.subagents).toHaveLength(1);
    expect(json.metrics).toBeDefined();
  });

  it("serves two GETs from one CLI probe (short TTL cache)", async () => {
    await GET();
    await GET();
    expect(mocked.safeExecFile).toHaveBeenCalledTimes(1);
  });
});
