import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  safeExecFile: vi.fn(),
}));

vi.mock("fs", async (orig) => {
  const mod = await orig<typeof import("fs")>();
  return { ...mod, default: { ...mod, existsSync: () => true } };
});
vi.mock("@/lib/openclaw-bin", () => ({ OPENCLAW_BIN: "openclaw" }));
vi.mock("@/lib/safe-exec", () => ({ safeExecFile: mocked.safeExecFile }));
vi.mock("@/lib/sqlite-wrapper", () => ({
  default: class {
    prepare() {
      return {
        all: () => [
          {
            id: "ev-1",
            type: "agent_action",
            description: "spawned subagent worker",
            status: "success",
            timestamp: new Date().toISOString(),
            duration_ms: 1200,
            metadata: JSON.stringify({ task: "worker", model: "glm" }),
          },
        ],
        get: () => ({ total: 2, success: 1 }),
      };
    }
    close() {}
  },
}));

let GET: typeof import("./route").GET;

const CLI = {
  sessions: [
    {
      key: "agent:main:subagent:abc-123",
      kind: "subagent",
      totalTokens: 10,
      ageMs: 1000,
      updatedAt: Date.now(),
    },
  ],
};

async function importRoute() {
  vi.resetModules();
  vi.clearAllMocks();
  const mod = await import("./route");
  GET = mod.GET;
}

describe("Subagents API cache", () => {
  beforeEach(async () => {
    await importRoute();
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
    expect(json.timestamp).toBeDefined();
  });

  it("serves two GETs from one CLI probe (short TTL cache)", async () => {
    await GET();
    await GET();
    expect(mocked.safeExecFile).toHaveBeenCalledTimes(1);
  });

  it("CLI failure returns empty payload", async () => {
    mocked.safeExecFile.mockReturnValue({ status: 1, stdout: "" });
    const res = await GET();
    const json = await res.json();
    expect(json.subagents).toEqual([]);
    expect(json.timeline).toEqual([]);
  });

  it("exception returns 500 with empty defaults", async () => {
    mocked.safeExecFile.mockImplementation(() => {
      throw new Error("boom");
    });
    const res = await GET();
    expect(res.status).toBe(500);
    const json = await res.json();
    expect(json.subagents).toEqual([]);
  });
});
