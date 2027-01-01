import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { auditLog, listAuditLog } from "./audit-log";
import { clearAllDataForTesting, getDb } from "@/lib/kanban-db";

describe("audit-log (R-AMC-7)", () => {
  beforeEach(() => {
    clearAllDataForTesting();
  });

  afterEach(() => {
    clearAllDataForTesting();
  });

  it("appends an entry and reads it back with parsed detail", () => {
    auditLog({
      actorId: "boti",
      actorType: "agent",
      action: "kanban.task.create",
      resource: "kanban_task",
      resourceId: "task-1",
      detail: { title: "Hello" },
    });

    const rows = listAuditLog();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorId: "boti",
      actorType: "agent",
      action: "kanban.task.create",
      resource: "kanban_task",
      resourceId: "task-1",
      detail: { title: "Hello" },
    });
    expect(rows[0].ts).toBeTruthy();
  });

  it("defaults actor to system and detail to null", () => {
    auditLog({ action: "admin.action", resource: "system" });
    const [row] = listAuditLog();
    expect(row.actorId).toBeNull();
    expect(row.actorType).toBe("system");
    expect(row.detail).toBeNull();
  });

  it("filters by resource, action and actorId, newest first, honouring limit/offset", () => {
    auditLog({ action: "kanban.task.create", resource: "kanban_task", resourceId: "a", actorId: "boti", actorType: "agent" });
    auditLog({ action: "kanban.task.update", resource: "kanban_task", resourceId: "b", actorId: "leo", actorType: "agent" });
    auditLog({ action: "kanban.column.create", resource: "kanban_column", resourceId: "c", actorId: "boti", actorType: "agent" });

    expect(listAuditLog({ resource: "kanban_column" })).toHaveLength(1);
    expect(listAuditLog({ action: "kanban.task.update" })).toHaveLength(1);
    expect(listAuditLog({ actorId: "boti" })).toHaveLength(2);

    const all = listAuditLog();
    expect(all.map((r) => r.resourceId)).toEqual(["c", "b", "a"]);
    expect(listAuditLog({ limit: 2, offset: 1 }).map((r) => r.resourceId)).toEqual(["b", "a"]);
  });

  it("is append-only: UPDATE is rejected", () => {
    auditLog({ action: "kanban.task.create", resource: "kanban_task", resourceId: "a" });
    expect(() =>
      getDb().prepare("UPDATE audit_log SET action = 'tampered'").run(),
    ).toThrow(/append-only/i);
    expect(listAuditLog()[0].action).toBe("kanban.task.create");
  });

  it("is append-only: DELETE is rejected", () => {
    auditLog({ action: "kanban.task.create", resource: "kanban_task", resourceId: "a" });
    expect(() => getDb().prepare("DELETE FROM audit_log").run()).toThrow(/append-only/i);
    expect(listAuditLog()).toHaveLength(1);
  });
});
