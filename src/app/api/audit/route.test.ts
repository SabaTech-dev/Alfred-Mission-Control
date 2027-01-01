import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "./route";
import { auditLog } from "@/lib/audit-log";
import { clearAllDataForTesting } from "@/lib/kanban-db";
import { jwtUtils } from "@/lib/jwt-utils";

function makeRequest(token?: string, query = ""): NextRequest {
  return new NextRequest(`http://localhost/api/audit${query}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
}

function mockRole(role: string | null) {
  if (role === null) {
    return vi.spyOn(jwtUtils, "verifyToken").mockResolvedValue(null);
  }
  return vi.spyOn(jwtUtils, "verifyToken").mockResolvedValue({
    sub: "admin",
    role,
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 3600,
  });
}

describe("GET /api/audit", () => {
  beforeEach(() => {
    clearAllDataForTesting();
    auditLog({
      actorId: "boti",
      actorType: "agent",
      action: "kanban.task.create",
      resource: "kanban_task",
      resourceId: "t1",
      detail: { title: "T" },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearAllDataForTesting();
  });

  it("returns 401 without a session token", async () => {
    const response = await GET(makeRequest());
    expect(response.status).toBe(401);
  });

  it("returns 403 for a non-admin session", async () => {
    mockRole("user");
    const response = await GET(makeRequest("token"));
    expect(response.status).toBe(403);
  });

  it("returns entries for an admin session", async () => {
    mockRole("admin");
    const response = await GET(makeRequest("token"));
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.entries).toHaveLength(1);
    expect(data.entries[0].action).toBe("kanban.task.create");
  });

  it("applies resource/limit filters", async () => {
    mockRole("admin");
    const filtered = await GET(makeRequest("token", "?resource=kanban_column"));
    expect((await filtered.json()).entries).toHaveLength(0);

    const limited = await GET(makeRequest("token", "?limit=1"));
    expect((await limited.json()).entries).toHaveLength(1);
  });
});
