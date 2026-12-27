/**
 * Agent Authentication Library
 *
 * Validates API requests from OpenClaw agents using API keys.
 * Each agent has a unique key configured in KANBAN_AGENT_KEYS env var.
 *
 * Format: KANBAN_AGENT_KEYS=boti:sk-key-1,leo:sk-key-2,memo:sk-key-3
 *
 * AMC-S2 hardening (threat-model STRIDE card 7811787c):
 *  - Rate-limit + lockout of failed agent-key validations, keyed
 *    `agent:<id>+<ip>` so a brute-force against one agent cannot lock out
 *    other legitimate agents (no collateral DoS).
 *  - Failures are logged with the attempted agentId and the source IP.
 *  - Keys may be stored hashed: `sha256:<hex>` instead of plaintext.
 *  - Keys may live in a separate file (KANBAN_AGENT_KEYS_FILE) that is
 *    re-read when its mtime changes → rotation without restart. Procedure:
 *    docs/agent-key-rotation.md.
 */
import { NextRequest, NextResponse } from "next/server";
import { RateLimiter, getClientIp } from "./rate-limiter";

// ============================================================================
// Types
// ============================================================================

export interface AgentAuthResult {
  agentId: string;
}

// ============================================================================
// Rate limiting (AMC-S2)
// ============================================================================

/**
 * Per agent-id + client-ip failure limiter.
 * 8 failures within 15 min → 15 min lockout for that (agent, ip) pair only.
 * A successful validation clears the pair's counter (self-healing for
 * legitimate agents that recover their key).
 */
export const agentKeyRateLimiter = new RateLimiter(
  8,
  15 * 60 * 1000,
  15 * 60 * 1000,
);

/** Test hook: reset the singleton limiter state. */
export function resetAgentKeyRateLimiter(): void {
  // Replace internals via a fresh limiter copy is not possible for a const
  // export; instead clear every tracked key.
  agentKeyRateLimiter.clearAll();
}

function logAuthEvent(event: string, agentId: string, ip: string, extra?: Record<string, unknown>): void {
  // AC2: failures logged with attempted agentId and source IP. Never log the key.
  console.warn(JSON.stringify({ event, agentId, ip, ...extra }));
}

// ============================================================================
// Agent Key Management
// ============================================================================

interface KeyCache {
  keys: Map<string, string>;
  fileMtimeMs: number | null;
}

let _agentKeys: KeyCache | null = null;

/**
 * Parse "id:key" pairs from a raw string. Values with the `sha256:` prefix
 * are stored as-is (hashed form) — see validateKeyMatch.
 */
function parseKeyEntries(raw: string): Map<string, string> {
  const keys = new Map<string, string>();
  for (const entry of raw.split(",")) {
    const trimmed = entry.trim();
    if (!trimmed) continue;

    const colonIndex = trimmed.indexOf(":");
    if (colonIndex === -1) continue;

    const agentId = trimmed.slice(0, colonIndex).trim();
    const apiKey = trimmed.slice(colonIndex + 1).trim();

    if (agentId && apiKey) {
      keys.set(agentId, apiKey);
    }
  }
  return keys;
}

/**
 * Load agent keys. Priority:
 *  1. KANBAN_AGENT_KEYS_FILE — a file with the same comma-separated format.
 *     Re-read when its mtime changes → rotation without restart.
 *  2. KANBAN_AGENT_KEYS / OPENCLAW_AGENT_KEYS env var (legacy).
 *
 * The env-var path is parsed fresh on every cache miss so runtime mutations
 * of process.env take effect without restart.
 */
function getAgentKeys(): Map<string, string> {
  const file = process.env.KANBAN_AGENT_KEYS_FILE;
  if (file) {
    // Node runtime routes only; guarded so an Edge deployment degrades to env.
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const fs = require("node:fs") as typeof import("node:fs");
      const stat = fs.statSync(file);
      const mtimeMs = stat.mtimeMs;
      if (_agentKeys && _agentKeys.fileMtimeMs === mtimeMs) {
        return _agentKeys.keys;
      }
      const raw = fs.readFileSync(file, "utf8");
      _agentKeys = { keys: parseKeyEntries(raw), fileMtimeMs: mtimeMs };
      return _agentKeys.keys;
    } catch (err) {
      console.warn(
        JSON.stringify({
          event: "agent_keys_file_error",
          error: err instanceof Error ? err.message : String(err),
        }),
      );
      // fall through to env
    }
  }

  // Env-var path: parsed fresh on every call so runtime mutations of
  // process.env take effect without restart (rotation without restart).
  const raw = process.env.KANBAN_AGENT_KEYS || process.env.OPENCLAW_AGENT_KEYS || "";
  const parsed = parseKeyEntries(raw);
  _agentKeys = { keys: parsed, fileMtimeMs: null };
  return parsed;
}

/**
 * Reset the agent keys cache (for testing)
 */
export function resetAgentKeysCache(): void {
  _agentKeys = null;
}

// ============================================================================
// Validation Functions
// ============================================================================

/**
 * Compare two strings in constant time to mitigate timing side-channel attacks.
 * Returns true if the strings are byte-equal. Length mismatch still consumes
 * a comparison so that an attacker cannot use response-time differences to
 * brute-force the key length or contents.
 */
function constantTimeEqual(a: string, b: string): boolean {
  // Edge-compatible: uses TextEncoder (Web API) + manual constant-time XOR.
  // No Buffer, no node:crypto — works in Next.js Edge Runtime.
  const encoder = new TextEncoder();
  const aBuf = encoder.encode(a);
  const bBuf = encoder.encode(b);

  const maxLen = Math.max(aBuf.length, bBuf.length);
  let result = aBuf.length ^ bBuf.length;

  for (let i = 0; i < maxLen; i++) {
    const aByte = i < aBuf.length ? aBuf[i] : 0;
    const bByte = i < bBuf.length ? bBuf[i] : 0;
    result |= aByte ^ bByte;
  }

  return result === 0;
}

/** SHA-256 hex digest via Web Crypto (Edge- and Node-compatible). */
async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Compare a presented key against the stored value.
 * Stored `sha256:<hex>` entries are hashed and compared in constant time;
 * plain entries use constantTimeEqual directly.
 */
async function validateKeyMatch(presented: string, stored: string): Promise<boolean> {
  if (stored.startsWith("sha256:")) {
    const expected = stored.slice("sha256:".length).trim();
    const actual = await sha256Hex(presented);
    return constantTimeEqual(actual, expected);
  }
  return constantTimeEqual(presented, stored);
}

/**
 * Validate agent authentication from request headers
 *
 * Required headers:
 * - X-Agent-Id: The agent's ID (e.g., "boti", "leo")
 * - X-Agent-Key: The agent's API key
 *
 * AMC-S2: failures are rate-limited per agent+ip and logged with the
 * attempted agentId and source IP.
 *
 * @param request - The incoming request
 * @returns Agent ID if valid, null if invalid or locked out
 */
export async function validateAgentAuth(request: NextRequest): Promise<string | null> {
  const ip = getClientIp(request);
  const agentId = request.headers.get("X-Agent-Id") ?? "unknown";
  const agentKey = request.headers.get("X-Agent-Key");
  const limiterKey = `agent:${agentId}:${ip}`;

  // Lockout check happens before key comparison: a locked pair is rejected
  // even with a correct key until the lockout expires. Keyed per agent+ip,
  // so other agents / ips are unaffected (AC1, no collateral DoS).
  const gate = agentKeyRateLimiter.check(limiterKey);
  if (!gate.allowed) {
    logAuthEvent("agent_auth_lockout", agentId, ip, {
      retryAfterSeconds: agentKeyRateLimiter.getRetryAfterSeconds(gate.retryAfterMs),
    });
    return null;
  }

  if (!agentId || agentId === "unknown" || !agentKey) {
    agentKeyRateLimiter.recordFailure(limiterKey);
    logAuthEvent("agent_auth_failure", agentId, ip, { reason: "missing_headers" });
    return null;
  }

  const keys = getAgentKeys();
  const expectedKey = keys.get(agentId);

  const ok = expectedKey ? await validateKeyMatch(agentKey, expectedKey) : false;

  if (!ok) {
    agentKeyRateLimiter.recordFailure(limiterKey);
    logAuthEvent("agent_auth_failure", agentId, ip, {
      reason: expectedKey ? "bad_key" : "unknown_agent",
    });
    return null;
  }

  // Success: clear the failure counter for this pair.
  agentKeyRateLimiter.clear(limiterKey);
  return agentId;
}

/**
 * Require agent authentication
 * Use as a middleware-like function in API routes
 *
 * @param request - The incoming request
 * @returns Agent ID if valid, or NextResponse with 401 error
 */
export async function requireAgentAuth(
  request: NextRequest
): Promise<AgentAuthResult | NextResponse> {
  const agentId = await validateAgentAuth(request);

  if (!agentId) {
    return NextResponse.json(
      {
        error: "Unauthorized",
        message: "Valid X-Agent-Id and X-Agent-Key headers required",
      },
      { status: 401 }
    );
  }

  return { agentId };
}

/**
 * Get list of configured agent IDs
 * Useful for UI filters
 *
 * @returns Array of agent IDs that have API keys configured
 */
export function getConfiguredAgents(): string[] {
  return Array.from(getAgentKeys().keys());
}
