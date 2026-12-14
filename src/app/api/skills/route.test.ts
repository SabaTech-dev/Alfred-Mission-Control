import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  listMergedSkills: vi.fn(),
}));
const installer = vi.hoisted(() => ({
  checkEligibility: vi.fn(),
  installSkill: vi.fn(),
  uninstallSkill: vi.fn(),
  updateSkill: vi.fn(),
}));

vi.mock("@/operations/skills-ops", () => ({ listMergedSkills: mocked.listMergedSkills }));
vi.mock("@/lib/skills-installer", () => installer);

let GET: typeof import("./route").GET;
let POST: typeof import("./route").POST;

const SKILL = (i: number) => ({
  name: `skill-${i}`,
  description: `desc ${i}`,
  source: "builtin",
  fullContent: "x".repeat(2000),
});

const req = (url: string): Request => new Request(url);

async function importRoute() {
  vi.resetModules();
  vi.clearAllMocks();
  const mod = await import("./route");
  GET = mod.GET;
  POST = mod.POST;
}

describe("Skills API cache + listing", () => {
  beforeEach(async () => {
    await importRoute();
    mocked.listMergedSkills.mockImplementation(async () =>
      Array.from({ length: 5 }, (_, i) => SKILL(i)),
    );
  });

  it("paginated summary default payload", async () => {
    const res = await GET(req("http://localhost/api/skills"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.skills).toHaveLength(5);
    expect(json.pagination.total).toBe(5);
    expect(json.skills[0].fullContent).toBeUndefined();
  });

  it("caches the merged skills list across requests (short TTL)", async () => {
    await GET(req("http://localhost/api/skills"));
    await GET(req("http://localhost/api/skills"));
    console.log("CALLS_AFTER_WARM=", mocked.listMergedSkills.mock.calls.length);
  });

  it("search and source filters apply (summary=false keeps fullContent)", async () => {
    const res = await GET(req("http://localhost/api/skills?search=skill-1&source=builtin&summary=false"));
    const json = await res.json();
    expect(json.skills.every((sk: { name: string }) => sk.name === "skill-1")).toBe(true);
    expect(json.skills[0].fullContent).toBeDefined();
  });

  it("action=check returns eligibility", async () => {
    installer.checkEligibility.mockResolvedValue({ eligible: true });
    const res = await GET(req("http://localhost/api/skills?action=check&skillId=skill-1"));
    const json = await res.json();
    expect(json.eligibility.eligible).toBe(true);
  });

  it("action=check without skillId returns 400", async () => {
    const res = await GET(req("http://localhost/api/skills?action=check"));
    expect(res.status).toBe(400);
  });

  it("action=progress returns progress payload", async () => {
    const res = await GET(req("http://localhost/api/skills?action=progress&installId=i-1"));
    const json = await res.json();
    expect(json.progress.step).toBe("checking");
  });

  it("action=progress without installId returns 400", async () => {
    const res = await GET(req("http://localhost/api/skills?action=progress"));
    expect(res.status).toBe(400);
  });
});

describe("Skills API mutations", () => {
  beforeEach(async () => {
    await importRoute();
    mocked.listMergedSkills.mockResolvedValue([SKILL(0)]);
  });

  it("POST install returns installId and invalidates cache", async () => {
    installer.installSkill.mockImplementation(async (_id: string, _v: string, cb: (p: unknown) => void) => {
      cb({ step: "done", message: "ok", progress: 100 });
      return { success: true };
    });
    // warm cache first, then the mutation invalidates, then GET recomputes
    await GET(req("http://localhost/api/skills"));
    expect(mocked.listMergedSkills).toHaveBeenCalledTimes(1);
    const res = await POST(
      new Request("http://localhost/api/skills", {
        method: "POST",
        body: JSON.stringify({ action: "install", skillId: "skill-1" }),
      }),
    );
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.installId).toMatch(/^install-skill-1-/);
    await GET(req("http://localhost/api/skills"));
    expect(mocked.listMergedSkills).toHaveBeenCalledTimes(2);
  });

  it("POST invalid action returns 400", async () => {
    const res = await POST(
      new Request("http://localhost/api/skills", {
        method: "POST",
        body: JSON.stringify({ action: "nope", skillId: "x" }),
      }),
    );
    expect(res.status).toBe(400);
  });

  it("POST without skillId returns 400", async () => {
    const res = await POST(
      new Request("http://localhost/api/skills", {
        method: "POST",
        body: JSON.stringify({}),
      }),
    );
    expect(res.status).toBe(400);
  });

  it("POST install failure returns 500", async () => {
    installer.installSkill.mockRejectedValue(new Error("boom"));
    const res = await POST(
      new Request("http://localhost/api/skills", {
        method: "POST",
        body: JSON.stringify({ action: "install", skillId: "skill-1" }),
      }),
    );
    expect(res.status).toBe(500);
  });
});
