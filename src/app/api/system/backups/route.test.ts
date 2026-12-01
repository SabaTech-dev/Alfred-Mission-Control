import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import { NextRequest } from "next/server";
import fs from "fs";
import os from "os";
import path from "path";

// Mock auth-helpers - all requests authenticated by default
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: vi.fn().mockResolvedValue({ authorized: true }),
  requireAgentOrSessionAuth: vi.fn().mockResolvedValue({ authorized: true }),
}));

// Isolation: the backups route resolves OPENCLAW_DIR at module load and
// used to operate on the REAL ~/.openclaw/backups directory. Point it at a
// throwaway temp dir BEFORE the dynamic import below.
const TEST_OPENCLAW_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "amc-backups-test-"));
process.env.OPENCLAW_DIR = TEST_OPENCLAW_DIR;

const { GET, POST, DELETE } = await import("./route");

const mockRequest = new Request("http://localhost:3000/api/system/backups");

async function expectResponse(promise: Promise<Response | undefined>): Promise<Response> {
  const r = await promise;
  if (!r) throw new Error("Expected a response");
  return r;
}

const BACKUP_DIR = path.join(TEST_OPENCLAW_DIR, "backups");

const indexPath = path.join(BACKUP_DIR, "index.json");

describe("Backup System API", () => {
  beforeEach(() => {
    // Clean backup index before each test
    try {
      if (fs.existsSync(indexPath)) {
        fs.writeFileSync(indexPath, "[]");
      }
    } catch {
      // ignore
    }
  });

  it("GET /api/system/backups should return 200 with empty list", async () => {
    const response = await expectResponse(GET(mockRequest as Parameters<typeof GET>[0]));
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.backups).toBeDefined();
    expect(Array.isArray(data.backups)).toBe(true);
    expect(typeof data.total).toBe("number");
  });

  it("POST /api/system/backups should create backup with status completed", async () => {
    const response = await expectResponse(POST(mockRequest as Parameters<typeof POST>[0]));
    expect(response.status).toBe(201);
    const data = await response.json();
    expect(data.id).toBeDefined();
    expect(data.status).toBe("completed");
    expect(typeof data.timestamp).toBe("string");
    expect(Array.isArray(data.components)).toBe(true);
    expect(typeof data.size_bytes).toBe("number");
  });

  it("GET after POST should show the created backup", async () => {
    await POST(mockRequest as Parameters<typeof POST>[0]);
    const response = await expectResponse(GET(mockRequest as Parameters<typeof GET>[0]));
    const data = await response.json();
    expect(data.total).toBeGreaterThanOrEqual(1);
    expect(data.backups[0].status).toBe("completed");
  });

  it("DELETE should remove backup by id", async () => {
    const createResp = await expectResponse(POST(mockRequest as Parameters<typeof POST>[0]));
    const { id } = await createResp.json();

    const request = new NextRequest(`http://localhost/api/system/backups?id=${id}`);
    const delResp = await expectResponse(DELETE(request));
    expect(delResp.status).toBe(200);

    const delData = await delResp.json();
    expect(delData.deleted).toBe(id);

    // Verify it's gone from list
    const listResp = await expectResponse(GET(mockRequest as Parameters<typeof GET>[0]));
    const listData = await listResp.json();
    const found = listData.backups.find((b: { id: string }) => b.id === id);
    expect(found).toBeUndefined();
  });

  it("DELETE nonexistent backup should return 404", async () => {
    const request = new NextRequest("http://localhost/api/system/backups?id=nonexistent-id");
    const response = await expectResponse(DELETE(request));
    expect(response.status).toBe(404);
  });

  it("DELETE without id should return 400", async () => {
    const request = new NextRequest("http://localhost/api/system/backups");
    const response = await expectResponse(DELETE(request));
    expect(response.status).toBe(400);
  });

  it("should handle multiple backups", async () => {
    await POST(mockRequest as Parameters<typeof POST>[0]);
    await POST(mockRequest as Parameters<typeof POST>[0]);
    await POST(mockRequest as Parameters<typeof POST>[0]);

    const response = await expectResponse(GET(mockRequest as Parameters<typeof GET>[0]));
    const data = await response.json();
    expect(data.total).toBeGreaterThanOrEqual(3);
  });

  it("POST backup should have valid UUID id", async () => {
    const response = await expectResponse(POST(mockRequest as Parameters<typeof POST>[0]));
    const data = await response.json();
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
    expect(data.id).toMatch(uuidRegex);
  });
});

afterAll(() => {
  // Remove the throwaway OPENCLAW_DIR tree (backups + index included).
  try {
    fs.rmSync(TEST_OPENCLAW_DIR, { recursive: true, force: true });
  } catch {
    // best-effort cleanup
  }
  delete process.env.OPENCLAW_DIR;
});

