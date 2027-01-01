import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-helpers";
import { jwtUtils } from "@/lib/jwt-utils";
import { isAdminFromToken } from "@/lib/role-based-access";
import { listAuditLog } from "@/lib/audit-log";

export const dynamic = "force-dynamic";

/**
 * GET /api/audit
 * Read-only view of the append-only audit_log. Admin sessions only.
 * Query params: resource, action, actorId, limit (default 100, max 500), offset
 */
export async function GET(request: NextRequest) {
  const authResult = await requireAuth(request);
  if (!authResult.authorized) {
    return authResult.error;
  }

  const token = jwtUtils.getTokenFromRequest(request);
  if (!token || !(await isAdminFromToken(token))) {
    return NextResponse.json(
      { error: "Forbidden", message: "Admin access required" },
      { status: 403 },
    );
  }

  try {
    const { searchParams } = new URL(request.url);
    const limitParam = Number(searchParams.get("limit"));
    const offsetParam = Number(searchParams.get("offset"));

    const entries = listAuditLog({
      resource: searchParams.get("resource") ?? undefined,
      action: searchParams.get("action") ?? undefined,
      actorId: searchParams.get("actorId") ?? undefined,
      limit: Number.isInteger(limitParam) && limitParam > 0 ? limitParam : undefined,
      offset: Number.isInteger(offsetParam) && offsetParam >= 0 ? offsetParam : undefined,
    });

    return NextResponse.json({ entries });
  } catch (error) {
    console.error("Failed to read audit log:", error);
    return NextResponse.json({ error: "Failed to read audit log" }, { status: 500 });
  }
}
