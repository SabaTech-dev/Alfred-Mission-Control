import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Root index for /api/wiki.
 *
 * Auditors and health probes hit the bare path expecting a 200 instead of a
 * 404; the real resources live in the subroutes listed below.
 */
export async function GET() {
  return NextResponse.json({
    ok: true,
    resource: "wiki",
    endpoints: [
      "/api/wiki/search",
      "/api/wiki/note",
      "/api/wiki/tree",
      "/api/wiki/backlinks",
      "/api/wiki/graph",
      "/api/wiki/meta",
      "/api/wiki/sync",
    ],
  });
}
