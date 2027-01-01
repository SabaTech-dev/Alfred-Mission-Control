import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { validateAgentAuth, agentHasScope, resetAgentKeysCache } from "./agent-auth";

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

describe("agent key scopes (F-AMC-4 / AGENT_KEY_SCOPES)", () => {
  const KEY_BOTI = "a".repeat(64);
  const KEY_LEO = "c".repeat(64);
  const prevScopes = process.env.AGENT_KEY_SCOPES;

  beforeEach(() => {
    process.env.OPENCLAW_AGENT_KEYS = `boti:${KEY_BOTI},leo:${KEY_LEO}`;
    // Grammar: agentId:scope1,scope2,agentId2:scope3
    process.env.AGENT_KEY_SCOPES =
      "boti:kanban,notifications,leo:read";
    resetAgentKeysCache();
  });

  afterEach(() => {
    if (prevScopes === undefined) delete process.env.AGENT_KEY_SCOPES;
    else process.env.AGENT_KEY_SCOPES = prevScopes;
    resetAgentKeysCache();
  });

  it("compat: no requiredScope keeps the old behaviour regardless of scopes", () => {
    expect(validateAgentAuth(makeRequest("boti", KEY_BOTI))).toBe("boti");
    expect(validateAgentAuth(makeRequest("leo", KEY_LEO))).toBe("leo");
  });

  it("accepts an agent that holds the required scope", () => {
    expect(validateAgentAuth(makeRequest("boti", KEY_BOTI), "kanban")).toBe("boti");
    expect(validateAgentAuth(makeRequest("leo", KEY_LEO), "read")).toBe("leo");
  });

  it("rejects a valid agent key that lacks the required scope", () => {
    expect(validateAgentAuth(makeRequest("boti", KEY_BOTI), "terminal")).toBeNull();
    expect(validateAgentAuth(makeRequest("leo", KEY_LEO), "files")).toBeNull();
  });

  it("rejects an agent with no AGENT_KEY_SCOPES entry when a scope is required", () => {
    delete process.env.AGENT_KEY_SCOPES;
    resetAgentKeysCache();
    expect(validateAgentAuth(makeRequest("boti", KEY_BOTI), "kanban")).toBeNull();
    expect(validateAgentAuth(makeRequest("boti", KEY_BOTI))).toBe("boti");
  });

  it("still rejects an invalid key before checking scopes", () => {
    expect(validateAgentAuth(makeRequest("boti", "b".repeat(64)), "kanban")).toBeNull();
    expect(validateAgentAuth(makeRequest("ghost", "0".repeat(64)), "kanban")).toBeNull();
  });

  it("agentHasScope reports per-agent scope membership", () => {
    expect(agentHasScope("boti", "kanban")).toBe(true);
    expect(agentHasScope("boti", "notifications")).toBe(true);
    expect(agentHasScope("boti", "terminal")).toBe(false);
    expect(agentHasScope("leo", "read")).toBe(true);
    expect(agentHasScope("main", "terminal")).toBe(false);
  });

  it("resetAgentKeysCache drops the memoized scopes map", () => {
    expect(agentHasScope("boti", "kanban")).toBe(true);
    process.env.AGENT_KEY_SCOPES = "boti:terminal";
    resetAgentKeysCache();
    expect(agentHasScope("boti", "kanban")).toBe(false);
    expect(agentHasScope("boti", "terminal")).toBe(true);
  });
});
