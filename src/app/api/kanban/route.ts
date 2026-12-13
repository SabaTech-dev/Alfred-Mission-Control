import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Root index for /api/kanban.
 *
 * Auditors and health probes hit the bare path expecting a 200 instead of a
 * 404; the real resources live in the subroutes listed below.
 */
export async function GET() {
  return NextResponse.json({
    ok: true,
    resource: "kanban",
    endpoints: [
      "/api/kanban/columns",
      "/api/kanban/columns/{id}",
      "/api/kanban/stats",
      "/api/kanban/metrics",
      "/api/kanban/stream",
      "/api/kanban/auto-enforce",
      "/api/kanban/tasks",
      "/api/kanban/tasks/{id}",
      "/api/kanban/tasks/{id}/move",
      "/api/kanban/tasks/{id}/comments",
      "/api/kanban/tasks/{id}/claim",
      "/api/kanban/agent/tasks",
      "/api/kanban/agent/tasks/{id}",
      "/api/kanban/agent/tasks/{id}/comments",
      "/api/kanban/agent/ids",
      "/api/kanban/agent/domains",
    ],
  });
}
