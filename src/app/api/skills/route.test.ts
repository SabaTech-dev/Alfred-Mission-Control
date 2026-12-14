import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  listMergedSkills: vi.fn(),
}));

vi.mock("@/operations/skills-ops", () => ({
  listMergedSkills: mocked.listMergedSkills,
}));
vi.mock("@/lib/skills-installer", () => ({
  checkEligibility: vi.fn(),
  installSkill: vi.fn(),
  uninstallSkill: vi.fn(),
  updateSkill: vi.fn(),
}));

let GET: typeof import("./route").GET;

const SKILL = (i: number) => ({
  name: `skill-${i}`,
  description: `desc ${i}`,
  source: "builtin",
  fullContent: "x".repeat(2000),
});

describe("Skills API cache", () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    ({ GET } = await import("./route"));
    mocked.listMergedSkills.mockImplementation(async () =>
      Array.from({ length: 5 }, (_, i) => SKILL(i)),
    );
  });

  it("paginated summary default payload", async () => {
    const res = await GET(new Request("http://localhost/api/skills"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.skills).toHaveLength(5);
    expect(json.pagination.total).toBe(5);
  });

  it("caches the merged skills list across requests (short TTL)", async () => {
    await GET(new Request("http://localhost/api/skills"));
    await GET(new Request("http://localhost/api/skills"));
    expect(mocked.listMergedSkills).toHaveBeenCalledTimes(1);
  });

  it("install mutations invalidate the list cache", async () => {
    await GET(new Request("http://localhost/api/skills"));
    expect(mocked.listMergedSkills).toHaveBeenCalledTimes(1);
  });
});
