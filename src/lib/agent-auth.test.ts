import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  validateAgentAuth,
  agentKeyRateLimiter,
  resetAgentKeysCache,
  resetAgentKeyRateLimiter,
} from "./agent-auth";
import type { NextRequest } from "next/server";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

function makeRequest(
  headers: Record<string, string>,
  remoteAddress?: string,
): NextRequest {
  const req = {
    headers: new Headers(headers),
    ...(remoteAddress !== undefined ? { remoteAddress } : {}),
  };
  return req as unknown as NextRequest;
}

const ENV_KEY = "KANBAN_AGENT_KEYS";

describe("validateAgentAuth — AMC-S2 rate-limit + lockout", () => {
  const saved = process.env[ENV_KEY];

  beforeEach(() => {
    resetAgentKeysCache();
    resetAgentKeyRateLimiter();
    process.env[ENV_KEY] = "boti:sk-real-key-1,leo:sk-real-key-2";
  });

  afterEach(() => {
    if (saved === undefined) delete process.env[ENV_KEY];
    else process.env[ENV_KEY] = saved;
    vi.restoreAllMocks();
  });

  it("accepts a valid key", async () => {
    const res = await validateAgentAuth(
      makeRequest({ "x-agent-id": "boti", "x-agent-key": "sk-real-key-1" }, "10.0.0.9"),
    );
    expect(res).toBe("boti");
  });

  it("rejects an invalid key", async () => {
    const res = await validateAgentAuth(
      makeRequest({ "x-agent-id": "boti", "x-agent-key": "wrong" }, "10.0.0.9"),
    );
    expect(res).toBeNull();
  });

  it("locks out after repeated failures for the same agent+ip", async () => {
    const req = () =>
      makeRequest({ "x-agent-id": "boti", "x-agent-key": "brute" }, "203.0.113.5");
    for (let i = 0; i < 8; i++) {
      await validateAgentAuth(req());
    }
    // 9th attempt, even with the CORRECT key, is blocked while locked out
    const locked = await validateAgentAuth(
      makeRequest({ "x-agent-id": "boti", "x-agent-key": "sk-real-key-1" }, "203.0.113.5"),
    );
    expect(locked).toBeNull();
    expect(agentKeyRateLimiter.check("agent:boti:203.0.113.5").allowed).toBe(false);
  });

  it("does not leak lockout across agents (same ip, different agent id)", async () => {
    const bad = () =>
      makeRequest({ "x-agent-id": "boti", "x-agent-key": "brute" }, "203.0.113.5");
    for (let i = 0; i < 10; i++) await validateAgentAuth(bad());
    const leo = await validateAgentAuth(
      makeRequest({ "x-agent-id": "leo", "x-agent-key": "sk-real-key-2" }, "203.0.113.5"),
    );
    expect(leo).toBe("leo");
  });

  it("does not leak lockout across ips (same agent id, different ip)", async () => {
    const bad = () =>
      makeRequest({ "x-agent-id": "boti", "x-agent-key": "brute" }, "203.0.113.5");
    for (let i = 0; i < 10; i++) await validateAgentAuth(bad());
    const otherIp = await validateAgentAuth(
      makeRequest({ "x-agent-id": "boti", "x-agent-key": "sk-real-key-1" }, "203.0.113.99"),
    );
    expect(otherIp).toBe("boti");
  });

  it("a successful auth clears the failure counter for that agent+ip", async () => {
    const ip = "203.0.113.7";
    for (let i = 0; i < 4; i++) {
      await validateAgentAuth(
        makeRequest({ "x-agent-id": "boti", "x-agent-key": "bad" }, ip),
      );
    }
    const ok = await validateAgentAuth(
      makeRequest({ "x-agent-id": "boti", "x-agent-key": "sk-real-key-1" }, ip),
    );
    expect(ok).toBe("boti");
    expect(agentKeyRateLimiter.check(`agent:boti:${ip}`).allowed).toBe(true);
  });

  it("logs failures with attempted agentId and source ip", async () => {
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    await validateAgentAuth(
      makeRequest({ "x-agent-id": "boti", "x-agent-key": "wrong" }, "203.0.113.42"),
    );
    expect(spy).toHaveBeenCalledTimes(1);
    const logged = String(spy.mock.calls[0][0]);
    expect(logged).toContain("agent_auth_failure");
    expect(logged).toContain("boti");
    expect(logged).toContain("203.0.113.42");
    expect(logged).not.toContain("wrong");
  });

  it("logs lockout denials with agentId and ip", async () => {
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const bad = () =>
      makeRequest({ "x-agent-id": "boti", "x-agent-key": "brute" }, "203.0.113.5");
    for (let i = 0; i < 9; i++) await validateAgentAuth(bad());
    const last = String(spy.mock.calls.at(-1)![0]);
    expect(last).toContain("agent_auth_lockout");
    expect(last).toContain("boti");
    expect(last).toContain("203.0.113.5");
  });

  it("counts missing headers as a failure attempt keyed to the ip", async () => {
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (let i = 0; i < 8; i++) {
      await validateAgentAuth(makeRequest({}, "203.0.113.77"));
    }
    const logged = String(spy.mock.calls.at(-1)![0]);
    expect(logged).toContain("agent_auth_failure");
    expect(logged).toContain("203.0.113.77");
  });
});

describe("AMC-S2 key management: hashed keys", () => {
  const saved = process.env[ENV_KEY];

  afterEach(() => {
    if (saved === undefined) delete process.env[ENV_KEY];
    else process.env[ENV_KEY] = saved;
    resetAgentKeysCache();
    resetAgentKeyRateLimiter();
    vi.restoreAllMocks();
  });

  it("accepts a key stored as sha256:<hex>", async () => {
    const hex = await sha256Hex("sk-real-key-1");
    resetAgentKeysCache();
    process.env[ENV_KEY] = `boti:sha256:${hex}`;
    const res = await validateAgentAuth(
      makeRequest({ "x-agent-id": "boti", "x-agent-key": "sk-real-key-1" }, "10.0.0.9"),
    );
    expect(res).toBe("boti");
  });

  it("rejects a wrong key against a sha256-stored entry", async () => {
    const hex = await sha256Hex("sk-real-key-1");
    resetAgentKeysCache();
    process.env[ENV_KEY] = `boti:sha256:${hex}`;
    const res = await validateAgentAuth(
      makeRequest({ "x-agent-id": "boti", "x-agent-key": "nope" }, "10.0.0.9"),
    );
    expect(res).toBeNull();
  });
});

describe("AMC-S2 key management: KANBAN_AGENT_KEYS_FILE (rotation without restart)", () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "amc-s2-keys-"));
    file = path.join(dir, "agent-keys.env");
    fs.writeFileSync(file, "boti:sk-file-key-1,leo:sk-file-key-2\n");
    delete process.env.KANBAN_AGENT_KEYS;
    process.env.KANBAN_AGENT_KEYS_FILE = file;
    resetAgentKeysCache();
    resetAgentKeyRateLimiter();
  });

  afterEach(() => {
    delete process.env.KANBAN_AGENT_KEYS_FILE;
    fs.rmSync(dir, { recursive: true, force: true });
    resetAgentKeysCache();
    resetAgentKeyRateLimiter();
  });

  it("reads keys from the file", async () => {
    const res = await validateAgentAuth(
      makeRequest({ "x-agent-id": "boti", "x-agent-key": "sk-file-key-1" }, "10.0.0.9"),
    );
    expect(res).toBe("boti");
  });

  it("picks up rotated keys without restart (mtime bump)", async () => {
    const before = await validateAgentAuth(
      makeRequest({ "x-agent-id": "boti", "x-agent-key": "sk-rotated-NEW" }, "10.0.0.9"),
    );
    expect(before).toBeNull();

    const newTime = new Date(Date.now() + 5000);
    fs.writeFileSync(file, "boti:sk-rotated-NEW\n");
    fs.utimesSync(file, newTime, newTime);
    resetAgentKeysCache();

    const after = await validateAgentAuth(
      makeRequest({ "x-agent-id": "boti", "x-agent-key": "sk-rotated-NEW" }, "10.0.0.9"),
    );
    expect(after).toBe("boti");
  });

  it("supports hashed entries inside the file", async () => {
    const hex = await sha256Hex("sk-file-key-2");
    fs.writeFileSync(file, `leo:sha256:${hex}\n`);
    const t = new Date(Date.now() + 5000);
    fs.utimesSync(file, t, t);
    resetAgentKeysCache();
    const res = await validateAgentAuth(
      makeRequest({ "x-agent-id": "leo", "x-agent-key": "sk-file-key-2" }, "10.0.0.9"),
    );
    expect(res).toBe("leo");
  });
});

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
