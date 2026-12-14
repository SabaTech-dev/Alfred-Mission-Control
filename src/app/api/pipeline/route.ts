import { NextResponse } from "next/server";
import {
  listOpportunities,
  createOpportunity,
  getPipelineKPIs,
} from "@/lib/pipeline-db";
import { validateBody, CreateOpportunitySchema } from "@/lib/api-validation";
import { paginate, parsePaginationParams } from "@/lib/api-pagination";

export const dynamic = "force-dynamic";

/**
 * GET /api/pipeline
 *
 * Query params (documented contract):
 * - `page`     (default 1)
 * - `limit`    (default 25, max 500)
 * - `stage`    (optional stage filter, e.g. `lead`, `won`)
 * - `search`   (optional substring match on company/title)
 * - `summary`  (default `true`: strips heavy `description`/`notes` fields.
 *               Pass `summary=false` for full records, e.g. edit forms.)
 *
 * Default response shape: { opportunities, kpis, pagination } — payload stays
 * small even with thousands of opportunities (fixes 62.8 MB responses).
 */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const params = parsePaginationParams(url, { limit: 25 });
    const stage = url.searchParams.get("stage");
    const search = url.searchParams.get("search") || "";
    const summary = url.searchParams.get("summary") !== "false";

    const [all, kpis] = [listOpportunities(), getPipelineKPIs()];

    let filtered = all;
    if (stage) {
      filtered = filtered.filter((o) => o.stage === stage);
    }
    if (search) {
      const q = search.toLowerCase();
      filtered = filtered.filter(
        (o) =>
          o.company.toLowerCase().includes(q) ||
          o.title.toLowerCase().includes(q),
      );
    }

    const { items, pagination } = paginate(filtered, params);
    const opportunities = summary
      ? items.map(({ description: _d, notes: _n, ...rest }) => rest)
      : items;

    return NextResponse.json({ opportunities, kpis, pagination });
  } catch (error) {
    console.error("Pipeline GET error:", error);
    // Graceful degradation: return empty data instead of 500
    // so the dashboard renders with a clean slate rather than crashing
    const emptyKpis = {
      total_pipeline_value: 0,
      weighted_pipeline_value: 0,
      won_value: 0,
      lost_value: 0,
      avg_deal_size: 0,
      win_rate: 0,
      total_opportunities: 0,
      by_stage: {},
    };
    return NextResponse.json({
      opportunities: [],
      kpis: emptyKpis,
      pagination: { page: 1, limit: 0, total: 0, totalPages: 1 },
    });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const validated = validateBody(CreateOpportunitySchema, body);
    if (!validated.success) {
      return validated.error;
    }
    const opp = createOpportunity(validated.data);
    return NextResponse.json(opp, { status: 201 });
  } catch (error) {
    console.error("Pipeline POST error:", error);
    return NextResponse.json({ error: "Failed to create opportunity" }, { status: 500 });
  }
}
