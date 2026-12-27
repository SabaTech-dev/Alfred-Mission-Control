/**
 * Authentication helpers for API routes.
 *
 * AUTHORIZATION MODEL:
 *
 * Public routes:
 * - /api/auth/login
 * - /api/auth/logout
 * - /api/health (minimal: { status } only; detail at /api/health/detail requires session)
 *
 * /api/heartbeat:
 * - GET /api/heartbeat → SESSION REQUIRED
 * - PUT /api/heartbeat → SESSION REQUIRED
 * - PATCH /api/heartbeat/agents/[id] → SESSION REQUIRED
 * - GET /api/heartbeat/tasks → AGENT KEY REQUIRED
 *
 * /api/kanban/agent (Agent endpoints):
 * - All endpoints require either:
 *   1) X-Agent-Id + X-Agent-Key headers, OR
 *   2) Authenticated human session (JWT)
 * - Uses requireAgentOrSessionAuth()
 *
 * Rationale:
 * - Minimize public surface area
 * - Keep auth policy explicit and consistent in route handlers
 */

import { NextRequest, NextResponse } from "next/server";
import { validateAgentAuth } from "@/lib/agent-auth";
import { jwtUtils } from "@/lib/jwt-utils";
import { sessionStore } from "@/lib/session-store";

/**
 * Discriminated auth results: `error` is guaranteed on the failure branch,
 * so `if (!auth.authorized) return auth.error;` can never return undefined.
 */
export type AuthResult =
  | { authorized: true }
  | { authorized: false; error: NextResponse };

export type AgentOrSessionAuthResult =
  | { authorized: true; authType: "agent" | "session"; agentId?: string }
  | { authorized: false; error: NextResponse };

export async function requireAuth(request: NextRequest): Promise<AuthResult> {
  const token = extractToken(request);

  if (!token) {
    return {
      authorized: false,
      error: NextResponse.json(
        { error: "Unauthorized", message: "Authentication required" },
        { status: 401 }
      ),
    };
  }

  // Try JWT validation first
  const isValidJwt = await jwtUtils.isValidToken(token);
  if (isValidJwt) {
    return { authorized: true };
  }

  // Fall back to session store (for test compatibility)
  // In tests, sessionStore.generateToken() creates UUID-based tokens
  const isValidSession = await sessionStore.validate(token);
  if (isValidSession) {
    return { authorized: true };
  }

  return {
    authorized: false,
    error: NextResponse.json(
      { error: "Unauthorized", message: "Invalid or expired token" },
      { status: 401 }
    ),
  };
}

export async function requireAgentOrSessionAuth(
  request: NextRequest
): Promise<AgentOrSessionAuthResult> {
  const agentId = await validateAgentAuth(request);
  if (agentId) {
    return {
      authorized: true,
      authType: "agent",
      agentId,
    };
  }

  const sessionAuth = await requireAuth(request);
  if (sessionAuth.authorized) {
    return {
      authorized: true,
      authType: "session",
    };
  }

  return {
    authorized: false,
    error: NextResponse.json(
      {
        error: "Unauthorized",
        message: "Valid X-Agent-Id and X-Agent-Key headers or authenticated session required",
      },
      { status: 401 }
    ),
  };
}

function extractToken(request: NextRequest): string | null {
  const authHeader = request.headers.get("Authorization");
  if (authHeader?.startsWith("Bearer ")) {
    return authHeader.slice(7);
  }
  return request.cookies.get("auth_token")?.value ?? null;
}
