/**
 * Agent Authentication Library
 * 
 * Validates API requests from OpenClaw agents using API keys.
 * Each agent has a unique key configured in OPENCLAW_AGENT_KEYS env var.
 * 
 * Format: OPENCLAW_AGENT_KEYS=boti:sk-key-1,leo:sk-key-2,memo:sk-key-3
 */
import { NextRequest, NextResponse } from "next/server";
// Edge Runtime: no Node.js 'crypto' imports — use Web APIs only

// ============================================================================
// Types
// ============================================================================

export interface AgentAuthResult {
  agentId: string;
}

// ============================================================================
// Agent Key Management
// ============================================================================

// Dummy key compared for unknown agent IDs so unknown ids take the same
// constant-time comparison path as known ids (no timing oracle).
const DUMMY_KEY = "0".repeat(64);

// Parse agent keys from environment (memoized)
let _agentKeys: Map<string, string> | null = null;

function getAgentKeys(): Map<string, string> {
  if (_agentKeys) return _agentKeys;

  _agentKeys = new Map();
  const raw = process.env.KANBAN_AGENT_KEYS || process.env.OPENCLAW_AGENT_KEYS || "";

  for (const entry of raw.split(",")) {
    const trimmed = entry.trim();
    if (!trimmed) continue;

    const colonIndex = trimmed.indexOf(":");
    if (colonIndex === -1) continue;

    const agentId = trimmed.slice(0, colonIndex).trim();
    const apiKey = trimmed.slice(colonIndex + 1).trim();

    if (agentId && apiKey) {
      _agentKeys.set(agentId, apiKey);
    }
  }

  return _agentKeys;
}

// Parse per-agent service scopes from AGENT_KEY_SCOPES (memoized).
// Grammar: agentId:scope1,scope2,agentId2:scope3 — a token containing ":"
// starts a new agent entry; a bare token adds a scope to the current agent.
let _agentScopes: Map<string, Set<string>> | null = null;

function getAgentScopes(): Map<string, Set<string>> {
  if (_agentScopes) return _agentScopes;

  _agentScopes = new Map();
  const raw = process.env.AGENT_KEY_SCOPES || "";
  let current: Set<string> | null = null;

  for (const token of raw.split(",")) {
    const entry = token.trim();
    if (!entry) continue;

    const colonIndex = entry.indexOf(":");
    if (colonIndex !== -1) {
      const agentId = entry.slice(0, colonIndex).trim();
      const scope = entry.slice(colonIndex + 1).trim();
      if (!agentId) continue;

      current = _agentScopes.get(agentId) ?? new Set<string>();
      _agentScopes.set(agentId, current);
      if (scope) current.add(scope);
    } else if (current) {
      current.add(entry);
    }
  }

  return _agentScopes;
}

/**
 * True when the agent holds the given service scope. Agents with no
 * AGENT_KEY_SCOPES entry hold no scopes (critical prefixes default-deny).
 */
export function agentHasScope(agentId: string, scope: string): boolean {
  return getAgentScopes().get(agentId)?.has(scope) ?? false;
}

/**
 * Reset the agent keys cache (for testing)
 */
export function resetAgentKeysCache(): void {
  _agentKeys = null;
  _agentScopes = null;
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

  // Length-independent comparison: always iterate over the longer buffer
  // so timing doesn't leak which string is the secret.
  const maxLen = Math.max(aBuf.length, bBuf.length);
  let result = aBuf.length ^ bBuf.length; // non-zero if lengths differ

  for (let i = 0; i < maxLen; i++) {
    const aByte = i < aBuf.length ? aBuf[i] : 0;
    const bByte = i < bBuf.length ? bBuf[i] : 0;
    result |= aByte ^ bByte;
  }

  return result === 0;
}

/**
 * Validate agent authentication from request headers
 *
 * Required headers:
 * - X-Agent-Id: The agent's ID (e.g., "boti", "leo")
 * - X-Agent-Key: The agent's API key
 *
 * @param request - The incoming request
 * @param requiredScope - Optional service scope the agent must hold
 * @returns Agent ID if valid, null if invalid
 */
export function validateAgentAuth(
  request: NextRequest,
  requiredScope?: string
): string | null {
  const agentId = request.headers.get("X-Agent-Id");
  const agentKey = request.headers.get("X-Agent-Key");

  if (!agentId || !agentKey) {
    return null;
  }

  const keys = getAgentKeys();
  const expectedKey = keys.get(agentId) ?? DUMMY_KEY;

  if (!keys.has(agentId) || !constantTimeEqual(agentKey, expectedKey)) {
    return null;
  }

  if (requiredScope && !agentHasScope(agentId, requiredScope)) {
    return null;
  }

  return agentId;
}

/**
 * Require agent authentication, *
 * Use as a middleware-like function in API routes
 *
 * @param request - The incoming request
 * @returns Agent ID if valid, or NextResponse with 401 error
 */
export function requireAgentAuth(
  request: NextRequest
): AgentAuthResult | NextResponse {
  const agentId = validateAgentAuth(request);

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
