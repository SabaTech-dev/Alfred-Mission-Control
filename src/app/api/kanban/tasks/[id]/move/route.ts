import { NextRequest, NextResponse } from "next/server";
import { moveTask, getTask } from "@/lib/kanban-db";
import { emitKanbanTaskMoved } from "@/lib/runtime-events";
import { requireAgentOrSessionAuth } from "@/lib/auth-helpers";
import { auditLogFromRequest } from "@/lib/audit-log";
import {
  updateOpportunity,
  listOpportunities 
} from "@/lib/pipeline-db";
import {
  extractOpportunityCompany,
  calculateOpportunityProgress,
  findActiveOpportunitiesByCompany,
  checkStageAdvancement
} from "@/lib/pipeline-kanban-bridge";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: Promise<{ id: string }>;
}

interface MoveTaskBody {
  targetColumnId: string;
  targetOrder?: number;
}

/**
 * POST /api/kanban/tasks/[id]/move
 * Move a task to a different column/position
 * Authorization: Requires authenticated session
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  const authResult = await requireAgentOrSessionAuth(request);
  if (!authResult.authorized) {
    return authResult.error;
  }

  try {
    const { id } = await params;

    if (!id) {
      return NextResponse.json(
        { error: "Task ID is required" },
        { status: 400 }
      );
    }

    const body: MoveTaskBody = await request.json();

    if (!body.targetColumnId || typeof body.targetColumnId !== "string") {
      return NextResponse.json(
        { error: "targetColumnId is required" },
        { status: 400 }
      );
    }

    if (body.targetOrder !== undefined && typeof body.targetOrder !== "number") {
      return NextResponse.json(
        { error: "targetOrder must be a number if provided" },
        { status: 400 }
      );
    }

    // Get task before move for event emission
    const taskBefore = getTask(id);
    const fromColumn = taskBefore?.status;
    const taskTitle = taskBefore?.title ?? "Unknown";

    const task = moveTask(id, body.targetColumnId, body.targetOrder);

    if (!task) {
      return NextResponse.json(
        { error: "Task or target column not found" },
        { status: 404 }
      );
    }

    await auditLogFromRequest(request, {
      action: "kanban.task.move",
      resource: "kanban_task",
      resourceId: id,
      detail: { from: fromColumn ?? null, to: body.targetColumnId },
    });

    // Emit real-time event if column actually changed
    if (fromColumn && fromColumn !== body.targetColumnId) {
      emitKanbanTaskMoved(id, taskTitle, fromColumn, body.targetColumnId);
    }

    // Pipeline-Kanban Bridge: Update opportunity progress if task is associated
    if (task.description) {
      const company = extractOpportunityCompany(task);
      if (company) {
        const activeOpps = findActiveOpportunitiesByCompany(listOpportunities, company);
        for (const opp of activeOpps) {
          const progress = calculateOpportunityProgress(opp);
          updateOpportunity(opp.id, { progress });
          console.log(`[Pipeline-Kanban Bridge] Updated progress for opportunity ${opp.company}: ${progress}% (task moved: ${task.title})`);
        }

        // Reverse sync: check if all tasks are done → advance opportunity stage
        if (body.targetColumnId === "done") {
          const advanced = checkStageAdvancement(company, listOpportunities, updateOpportunity);
          if (advanced.length > 0) {
            console.log(`[Pipeline-Kanban Bridge] Auto-advanced ${advanced.length} opportunity stage(s) for ${company}`);
          }
        }
      }
    }

    return NextResponse.json({ task });
  } catch (error) {
    console.error("Failed to move task:", error);
    return NextResponse.json(
      { error: "Failed to move task" },
      { status: 500 }
    );
  }
}
