import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  execFileAsync: vi.fn(),
  withTimeout: vi.fn(),
}));

vi.mock("child_process", () => ({ default: { execFile: vi.fn() }, execFile: vi.fn() }));
vi.mock("util", async (orig) => {
  const mod = await orig<typeof import("util")>();
  return { ...mod, promisify: () => mocked.execFileAsync };
});
vi.mock("@/lib/with-timeout", () => ({ withTimeout: mocked.withTimeout }));
vi.mock("@/lib/openclaw-bin", () => ({ OPENCLAW_BIN: "openclaw" }));

let GET: typeof import("./route").GET;

const CLI_OUT = JSON.stringify({
  sessions: [
    { key: "agent:main:main", kind: "direct", inputTokens: 1, outputTokens: 2, ageMs: 10 },
  ],
});

describe("Sessions API cache", () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    ({ GET } = await import("./route"));
    mocked.withTimeout.mockResolvedValue({ stdout: CLI_OUT });
  });

  it("maps CLI sessions to minimal shape", async () => {
    const res = await GET();
    const json = await res.json();
    expect(json.sessions).toHaveLength(1);
    expect(json.sessions[0].totalTokens).toBe(3);
    expect(json.timestamp).toBeDefined();
  });

  it("serves two GETs from one CLI probe (short TTL cache)", async () => {
    await GET();
    await GET();
    expect(mocked.withTimeout).toHaveBeenCalledTimes(1);
  });

  it("failure returns empty snapshot", async () => {
    mocked.withTimeout.mockRejectedValue(new Error("boom"));
    const res = await GET();
    const json = await res.json();
    expect(json.sessions).toEqual([]);
  });
});
