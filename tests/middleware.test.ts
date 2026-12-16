import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { middleware, config } from "../middleware";
import { resetAgentKeysCache } from "@/lib/agent-auth";
import { jwtUtils } from "@/lib/jwt-utils";
import * as roleAccess from "@/lib/role-based-access";

const previousAgentKeys = process.env.OPENCLAW_AGENT_KEYS;
const AUTH_TOKEN = "browser-session-token";

describe("middleware auth policy", () => {
  beforeEach(() => {
    process.env.OPENCLAW_AGENT_KEYS = "agent-a:key-agent-a";
    resetAgentKeysCache();
    vi.spyOn(jwtUtils, "isValidToken").mockResolvedValue(true);
  });

  afterEach(() => {
    if (previousAgentKeys === undefined) {
      delete process.env.OPENCLAW_AGENT_KEYS;
    } else {
      process.env.OPENCLAW_AGENT_KEYS = previousAgentKeys;
    }

    resetAgentKeysCache();
    vi.restoreAllMocks();
  });

  it("allows public auth routes", async () => {
    const request = new NextRequest(new URL("http://localhost/api/auth/login"));
    const response = await middleware(request);

    expect(response.status).toBe(200);
  });

  it("excludes vendored unicode-font-resolver assets from auth matcher (audit b7cc4088 #4)", async () => {
    // Next anchors the matcher at the path start; mirror that here.
    const matcher = new RegExp("^" + (config.matcher as string[])[0]);
    for (const path of [
      "/unicode-font-resolver/font-meta/emoji-7.json",
      "/unicode-font-resolver/codepoint-index/plane1/1f600-1f6ff.json",
      "/unicode-font-resolver/font-files/emoji-7/sans-serif.normal.400.woff",
      "/unicode-font-resolver/codepoint-index/plane0/latin.json",
    ]) {
      expect(matcher.test(path)).toBe(false);
    }
    // guard: protected routes must still be matched
    expect(matcher.test("/api/git")).toBe(true);
    expect(matcher.test("/office")).toBe(true);
  });

  it("blocks non-whitelisted auth-like routes", async () => {
    const request = new NextRequest(new URL("http://localhost/api/auth/internal"));
    const response = await middleware(request);

    expect(response.status).toBe(401);
  });

  it("blocks protected API routes without session", async () => {
    const request = new NextRequest(new URL("http://localhost/api/git"));
    const response = await middleware(request);
    const data = await response.json();

    expect(response.status).toBe(401);
    expect(data.error).toBe("Unauthorized");
  });

  it("allows protected API routes with valid session", async () => {
    const request = new NextRequest(new URL("http://localhost/api/git"), {
      headers: { Authorization: `Bearer ${AUTH_TOKEN}` },
    });

    const response = await middleware(request);
    expect(response.status).toBe(200);
  });

  it("blocks agent routes when agent credentials are missing", async () => {
    const request = new NextRequest(new URL("http://localhost/api/heartbeat/tasks"));
    const response = await middleware(request);

    expect(response.status).toBe(401);
  });

  it("allows authenticated browser sessions on dashboard operational APIs", async () => {
    const routes = [
      "/api/sessions",
      "/api/config",
      "/api/cron",
      "/api/heartbeat",
      "/api/subagents",
      "/api/handoffs",
      "/api/terminal",
      "/api/collect-usage",
    ];

    for (const route of routes) {
      const request = new NextRequest(new URL(`http://localhost${route}`), {
        headers: { Authorization: `Bearer ${AUTH_TOKEN}` },
      });

      const response = await middleware(request);
      expect(response.status, route).toBe(200);
    }
  });

  it("allows agent routes with valid agent credentials", async () => {
    const request = new NextRequest(new URL("http://localhost/api/heartbeat/tasks"), {
      headers: {
        "X-Agent-Id": "agent-a",
        "X-Agent-Key": "key-agent-a",
      },
    });

    const response = await middleware(request);
    expect(response.status).toBe(200);
  });

  it("does not allow session-only access to heartbeat agent route", async () => {
    const request = new NextRequest(new URL("http://localhost/api/heartbeat/tasks"), {
      headers: { Authorization: `Bearer ${AUTH_TOKEN}` },
    });

    const response = await middleware(request);
    expect(response.status).toBe(401);
  });

  it("allows session access to kanban agent routes", async () => {
    const request = new NextRequest(new URL("http://localhost/api/kanban/agent/tasks"), {
      headers: { Authorization: `Bearer ${AUTH_TOKEN}` },
    });

    const response = await middleware(request);
    expect(response.status).toBe(200);
  });

  // F-D: prefix matching must be per-segment, not raw startsWith.
  // Sibling paths must not inherit the prefix's agent-credential policy.
  it("does not match sibling paths that extend a protected prefix (F-D)", async () => {
    const siblings = [
      "/api/configx",
      "/api/cron-jobs-extra",
      "/api/kanban-evil",
      "/api/sessions-admin",
    ];

    for (const route of siblings) {
      const request = new NextRequest(new URL(`http://localhost${route}`), {
        headers: {
          "X-Agent-Id": "agent-a",
          "X-Agent-Key": "key-agent-a",
        },
      });
      const response = await middleware(request);
      expect(response.status, route).toBe(401);
    }
  });

  it("matches nested subpaths of protected prefixes (F-D)", async () => {
    const request = new NextRequest(new URL("http://localhost/api/kanban/agent/tasks"), {
      headers: {
        "X-Agent-Id": "agent-a",
        "X-Agent-Key": "key-agent-a",
      },
    });

    const response = await middleware(request);
    expect(response.status).toBe(200);
  });

  // F-B: /api/health stays public, but its detail subpath requires auth
  it("keeps /api/health public but requires auth for /api/health/detail (F-B)", async () => {
    const health = await middleware(
      new NextRequest(new URL("http://localhost/api/health"))
    );
    expect(health.status).toBe(200);

    const detail = await middleware(
      new NextRequest(new URL("http://localhost/api/health/detail"))
    );
    expect(detail.status).toBe(401);
  });
});

// --- Coverage additions (card 3a6b72cc, 16-dic): startup validation + admin-route branches ---

describe("middleware startup validation", () => {
  it("throws at import time when JWT_SECRET is missing (lines 11-14)", async () => {
    const prevSecret = process.env.JWT_SECRET;
    delete process.env.JWT_SECRET;
    vi.resetModules();
    await expect(import("../middleware")).rejects.toThrow(
      /JWT_SECRET not configured/
    );
    if (prevSecret !== undefined) {
      process.env.JWT_SECRET = prevSecret;
    } else {
      process.env.JWT_SECRET = "x".repeat(48);
    }
    vi.resetModules();
    await import("../middleware");
  });

  it("accepts a JWT_SECRET of exactly 32 characters", async () => {
    const prevSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = "a".repeat(32);
    vi.resetModules();
    await expect(import("../middleware")).resolves.toBeTruthy();
    if (prevSecret !== undefined) {
      process.env.JWT_SECRET = prevSecret;
    } else {
      process.env.JWT_SECRET = "x".repeat(48);
    }
    vi.resetModules();
    await import("../middleware");
  });
});

describe("middleware admin-route branches", () => {
  beforeEach(() => {
    vi.spyOn(jwtUtils, "isValidToken").mockResolvedValue(true);
    vi.spyOn(roleAccess, "isAdminRoute").mockImplementation(
      (pathname: string) =>
        pathname === "/admin" || pathname === "/api/admin-secret"
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("redirects non-admin sessions on admin pages to /forbidden", async () => {
    vi.spyOn(roleAccess, "isAdminFromToken").mockResolvedValue(false);
    const request = new NextRequest(new URL("http://localhost/admin"), {
      headers: { Authorization: `Bearer ${AUTH_TOKEN}` },
    });

    const response = await middleware(request);
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toContain("/forbidden");
  });

  it("returns 403 JSON for non-admin sessions on admin APIs", async () => {
    vi.spyOn(roleAccess, "isAdminFromToken").mockResolvedValue(false);
    const request = new NextRequest(new URL("http://localhost/api/admin-secret"), {
      headers: { Authorization: `Bearer ${AUTH_TOKEN}` },
    });

    const response = await middleware(request);
    const data = await response.json();
    expect(response.status).toBe(403);
    expect(data.error).toBe("Forbidden");
    expect(data.message).toBe("Admin access required");
  });

  it("returns 403 JSON when admin route has no extractable token", async () => {
    const tokenSpy = vi
      .spyOn(jwtUtils, "getTokenFromRequest")
      .mockReturnValue(null);
    vi.spyOn(roleAccess, "isAdminFromToken").mockResolvedValue(true);
    // Authenticated session (isValidToken mocked true) but no extractable token
    // at the admin gate (getTokenFromRequest spied to null).
    const request = new NextRequest(new URL("http://localhost/admin"), {
      headers: { Authorization: `Bearer ${AUTH_TOKEN}` },
    });

    const response = await middleware(request);
    const data = await response.json();
    expect(response.status).toBe(403);
    expect(data.error).toBe("Forbidden");
    tokenSpy.mockRestore();
  });

  it("allows admin sessions through admin pages", async () => {
    vi.spyOn(roleAccess, "isAdminFromToken").mockResolvedValue(true);
    const request = new NextRequest(new URL("http://localhost/admin"), {
      headers: { Authorization: `Bearer ${AUTH_TOKEN}` },
    });

    const response = await middleware(request);
    expect(response.status).toBe(200);
  });
});

describe("middleware page-route branches", () => {
  beforeEach(() => {
    vi.spyOn(jwtUtils, "isValidToken").mockResolvedValue(true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("allows the /login page without auth", async () => {
    const response = await middleware(
      new NextRequest(new URL("http://localhost/login"))
    );
    expect(response.status).toBe(200);
  });

  it("redirects unauthenticated page requests to /login preserving the origin path", async () => {
    const response = await middleware(
      new NextRequest(new URL("http://localhost/office"))
    );
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location") || "");
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("from")).toBe("/office");
  });
});
