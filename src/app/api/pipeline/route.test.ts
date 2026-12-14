import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  listOpportunities: vi.fn(),
  getPipelineKPIs: vi.fn(),
  createOpportunity: vi.fn(),
}));

vi.mock("@/lib/pipeline-db", () => mocked);
vi.mock("@/lib/api-validation", () => ({
  validateBody: vi.fn(),
  CreateOpportunitySchema: {},
}));

import { GET, POST } from "./route";
import { validateBody } from "@/lib/api-validation";

function opp(i: number, extra: Record<string, unknown> = {}) {
  return {
    id: `opp-${i}`,
    company: `Company ${i}`,
    title: `Deal ${i}`,
    stage: "lead",
    value: 1000 + i,
    description: "d".repeat(5000),
    notes: "n".repeat(5000),
    ...extra,
  };
}

const req = (url: string): Request => new Request(url);

describe("Pipeline API pagination + summary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocked.listOpportunities.mockReturnValue(Array.from({ length: 25 }, (_, i) => opp(i)));
    mocked.getPipelineKPIs.mockReturnValue({ total_pipeline_value: 1, total_opportunities: 25 });
  });

  it("returns paginated summary payload by default (heavy fields stripped)", async () => {
    const res = await GET(req("http://localhost/api/pipeline"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.opportunities).toHaveLength(25); // default limit
    expect(json.pagination).toEqual({ page: 1, limit: 25, total: 25, totalPages: 1 });
    expect(json.kpis).toBeDefined();
    for (const o of json.opportunities) {
      expect(o.description).toBeUndefined();
      expect(o.notes).toBeUndefined();
    }
  });

  it("honors page/limit params", async () => {
    const res = await GET(req("http://localhost/api/pipeline?page=2&limit=5"));
    const json = await res.json();
    expect(json.opportunities).toHaveLength(5);
    expect(json.pagination.page).toBe(2);
    expect(json.pagination.totalPages).toBe(5);
  });

  it("summary=false returns heavy fields for full records", async () => {
    const res = await GET(req("http://localhost/api/pipeline?page=1&limit=3&summary=false"));
    const json = await res.json();
    expect(json.opportunities[0].description).toBeDefined();
    expect(json.opportunities[0].notes).toBeDefined();
  });

  it("filters by stage", async () => {
    mocked.listOpportunities.mockReturnValue([
      opp(1, { stage: "won" }),
      opp(2, { stage: "lead" }),
      opp(3, { stage: "won" }),
    ]);
    const res = await GET(req("http://localhost/api/pipeline?stage=won"));
    const json = await res.json();
    expect(json.pagination.total).toBe(2);
    expect(json.opportunities.every((o: { stage: string }) => o.stage === "won")).toBe(true);
  });

  it("filters by search on company/title", async () => {
    const res = await GET(req("http://localhost/api/pipeline?search=Company%201"));
    const json = await res.json();
    expect(json.pagination.total).toBeGreaterThan(0);
    expect(json.opportunities.every((o: { company: string }) => o.company.includes("Company 1"))).toBe(true);
  });

  it("graceful degradation keeps empty shape with pagination", async () => {
    mocked.listOpportunities.mockImplementation(() => {
      throw new Error("db down");
    });
    const res = await GET(req("http://localhost/api/pipeline"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.opportunities).toEqual([]);
    expect(json.pagination.total).toBe(0);
    expect(json.kpis.total_opportunities).toBe(0);
  });

  it("POST creates an opportunity (201)", async () => {
    (validateBody as ReturnType<typeof vi.fn>).mockReturnValueOnce({
      success: true,
      data: { company: "x", title: "y", value: 1 },
    });
    mocked.createOpportunity.mockReturnValue({ id: "new" });
    const created = await POST(
      new Request("http://localhost/api/pipeline", {
        method: "POST",
        body: JSON.stringify({ company: "x", title: "y", value: 1 }),
      }),
    );
    expect(created.status).toBe(201);
  });

  it("POST returns 500 when creation fails", async () => {
    (validateBody as ReturnType<typeof vi.fn>).mockReturnValueOnce({
      success: true,
      data: { company: "x", title: "y", value: 1 },
    });
    mocked.createOpportunity.mockImplementation(() => {
      throw new Error("boom");
    });
    const res = await POST(
      new Request("http://localhost/api/pipeline", {
        method: "POST",
        body: JSON.stringify({ company: "x", title: "y", value: 1 }),
      }),
    );
    expect(res.status).toBe(500);
  });
});
