/**
 * Append-only audit trail for mutating actions (R-AMC-7).
 *
 * Rows are INSERT-only: SQLite triggers abort any UPDATE or DELETE on
 * `audit_log` (see AUDIT_LOG_TRIGGERS in kanban-schema.ts).
 */
import type { NextRequest } from "next/server";
import { getDb } from "@/lib/kanban-db";
import { validateAgentAuth } from "@/lib/agent-auth";
import { jwtUtils } from "@/lib/jwt-utils";

export type AuditActorType = "agent" | "session" | "system";

export interface AuditLogInput {
  actorId?: string | null;
  actorType?: AuditActorType;
  action: string;
  resource: string;
  resourceId?: string | null;
  detail?: Record<string, unknown> | null;
}

export interface AuditLogEntry {
  id: number;
  ts: string;
  actorId: string | null;
  actorType: AuditActorType;
  action: string;
  resource: string;
  resourceId: string | null;
  detail: Record<string, unknown> | null;
}

export interface AuditLogFilters {
  resource?: string;
  action?: string;
  actorId?: string;
  limit?: number;
  offset?: number;
}

const MAX_LIMIT = 500;

/**
 * Append one audit entry.
 */
export function auditLog(input: AuditLogInput): void {
  getDb()
    .prepare(
      `INSERT INTO audit_log (ts, actor_id, actor_type, action, resource, resource_id, detail_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      new Date().toISOString(),
      input.actorId ?? null,
      input.actorType ?? "system",
      input.action,
      input.resource,
      input.resourceId ?? null,
      input.detail ? JSON.stringify(input.detail) : null,
    );
}

/**
 * Append an audit entry, resolving the actor from the request
 * (agent key first, then JWT session, else system).
 */
export async function auditLogFromRequest(
  request: NextRequest,
  entry: Omit<AuditLogInput, "actorId" | "actorType">,
): Promise<void> {
  const agentId = validateAgentAuth(request);
  if (agentId) {
    auditLog({ ...entry, actorId: agentId, actorType: "agent" });
    return;
  }

  const token = jwtUtils.getTokenFromRequest(request);
  if (token) {
    const payload = await jwtUtils.verifyToken(token);
    auditLog({ ...entry, actorId: payload?.sub ?? "session", actorType: "session" });
    return;
  }

  auditLog({ ...entry, actorId: null, actorType: "system" });
}

interface RawAuditRow {
  id: number;
  ts: string;
  actor_id: string | null;
  actor_type: string;
  action: string;
  resource: string;
  resource_id: string | null;
  detail_json: string | null;
}

/**
 * Read audit entries, newest first.
 */
export function listAuditLog(filters: AuditLogFilters = {}): AuditLogEntry[] {
  const where: string[] = [];
  const params: (string | number)[] = [];

  if (filters.resource) {
    where.push("resource = ?");
    params.push(filters.resource);
  }
  if (filters.action) {
    where.push("action = ?");
    params.push(filters.action);
  }
  if (filters.actorId) {
    where.push("actor_id = ?");
    params.push(filters.actorId);
  }

  const limit = Math.min(Math.max(1, filters.limit ?? 100), MAX_LIMIT);
  const offset = Math.max(0, filters.offset ?? 0);

  const sql = `
    SELECT id, ts, actor_id, actor_type, action, resource, resource_id, detail_json
    FROM audit_log
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY id DESC
    LIMIT ? OFFSET ?
  `;

  const rows = getDb().prepare(sql).all(...params, limit, offset) as RawAuditRow[];

  return rows.map((row) => ({
    id: row.id,
    ts: row.ts,
    actorId: row.actor_id,
    actorType: row.actor_type as AuditActorType,
    action: row.action,
    resource: row.resource,
    resourceId: row.resource_id,
    detail: row.detail_json ? (JSON.parse(row.detail_json) as Record<string, unknown>) : null,
  }));
}
