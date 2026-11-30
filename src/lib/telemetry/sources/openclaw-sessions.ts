// OpenClaw sessions telemetry source — read-only stub.
//
// The real CLI-backed implementation was removed during the sessions rewrite
// (commit b2ab5ed): the dashboard no longer spawns `openclaw sessions` for
// telemetry. The async signature and typed contract are kept so upstream
// consumers (dashboard-snapshot, agent-ops and their tests) keep compiling.
import type { AgentSessionTelemetry, TelemetryDegradation } from "@/lib/telemetry/types";

export async function getOpenClawSessionsTelemetry(): Promise<{
  sessions: AgentSessionTelemetry[];
  degraded: TelemetryDegradation[];
}> {
  return { sessions: [], degraded: [] };
}
