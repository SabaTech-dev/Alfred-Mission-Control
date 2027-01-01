import { describe, it, expect, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { validateAgentAuth, resetAgentKeysCache } from "./agent-auth";

function makeRequest(agentId: string, agentKey: string): NextRequest {
  return new NextRequest("http://localhost/api/kanban/tasks", {
    headers: { "X-Agent-Id": agentId, "X-Agent-Key": agentKey },
  });
}

describe("validateAgentAuth (F-AMC-1 dummy-key compare)", () => {
  beforeEach(() => {
    process.env.OPENCLAW_AGENT_KEYS = "boti:" + "a".repeat(64);
    resetAgentKeysCache();
  });

  it("returns the agent id for a valid key", () => {
    expect(validateAgentAuth(makeRequest("boti", "a".repeat(64)))).toBe("boti");
  });

  it("rejects a known agent id with the wrong key", () => {
    expect(validateAgentAuth(makeRequest("boti", "b".repeat(64)))).toBeNull();
  });

  it("rejects an unknown agent id", () => {
    expect(validateAgentAuth(makeRequest("ghost", "b".repeat(64)))).toBeNull();
  });

  it("rejects an unknown agent id even when the key equals the dummy key", () => {
    expect(validateAgentAuth(makeRequest("ghost", "0".repeat(64)))).toBeNull();
  });

  it("rejects missing headers", () => {
    expect(validateAgentAuth(new NextRequest("http://localhost/api/kanban/tasks"))).toBeNull();
  });
});
