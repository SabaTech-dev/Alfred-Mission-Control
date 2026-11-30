// Stub - OpenClaw chat sessions integration

export interface AgentSession {
  key: string;
  sessionId: string;
  updatedAt: number;
  label: string;
  isMain: boolean;
}

export function listAgentSessions(agentId: string): AgentSession[] {
  return [];
}

export function resolveCanonicalSession(agentId: string): AgentSession | null {
  return null;
}

export function getAgentSessionsDir(_agentId: string): string {
  return "";
}

export function readAgentSessionStore(_agentId: string): {
  records: Record<string, Record<string, unknown>>;
} {
  return { records: {} };
}
