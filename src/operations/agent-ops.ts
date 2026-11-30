/**
 * Agent Operations - Business logic for agent management
 */
import type { OperationResult } from "./index";
import { getActivities } from "@/lib/activities-db"
import { getAgentDefaults } from "@/lib/agent-auto-config"
import {
  addPersistedCustomAgent,
  AGENT_MOOD,
  AGENT_RUNTIME_STATUS,
  clearPersistedStatusOverride,
  getPersistedCustomAgents,
  getPersistedMood,
  getPersistedStatusOverride,
  removePersistedCustomAgent,
  setPersistedMood,
  setPersistedStatusOverride,
} from "@/lib/agent-state-store";
import { getOpenClawSessionsTelemetry } from "@/lib/telemetry/sources/openclaw-sessions";
import { getModelDisplayName } from "@/lib/model-utils";
import { createAsyncCache } from "@/lib/cache";
import { runCliJson } from "@/lib/cli-runner";
import { readFileSync, existsSync, readdirSync } from "fs";
import { join } from "path";

const OPENCLAW_DIR = process.env.OPENCLAW_DIR || "/home/joker/.openclaw";
const HOME_DIR = process.env.HOME || "/root";

// Per-request tracing logs (agent lists, per-agent freshness) are noisy in
// production at dashboard-polling frequency. Opt in with AMC_AGENT_OPS_DEBUG=true.
function debugLog(...args: unknown[]): void {
  if (process.env.AMC_AGENT_OPS_DEBUG === "true") {
    console.log(...args);
  }
}

// ----------------------------------------------------------------------------
// Cached, non-blocking CLI enrichment.
//
// History: `loadAgentsFromConfig()` used to call `execSync("openclaw agents
// list --json")` inline. That synchronous subprocess call blocked the Node
// event loop for ~5 s (the CLI's startup cost) on EVERY render of /agents
// and /api/agents. The browser-side App Router would then abort the RSC
// navigation that was waiting on the same event loop, breaking SPA routing
// for those pages.
//
// `getCliAgentMapCached()` is the replacement: it is async (uses the
// async `runCliJson` helper, so the event loop keeps serving other
// requests), it deduplicates concurrent in-flight callers to a single
// subprocess, and it memoises the result for `CLI_CACHE_TTL_MS` so
// repeated renders in the same tick (or within a minute) do not re-spawn
// the CLI.
// ----------------------------------------------------------------------------

const CLI_CACHE_TTL_MS = 60_000;
const CLI_TIMEOUT_MS = 5_000;
const CLI_LABEL = "openclaw-agents-list";

type CliAgentEntry = {
  id: string;
  identityName?: string;
  workspace?: string;
  model?: string;
  [k: string]: unknown;
};

let _cliCacheEntry: {
  promise: Promise<Map<string, CliAgentEntry>>;
  ts: number;
} | null = null;

/**
 * Returns a Map of `agentId -> CLI agent record`, fetched from
 * `openclaw agents list --json`. Results are cached for `CLI_CACHE_TTL_MS`
 * and concurrent callers share the same in-flight promise (so a cold cache
 * under load spawns at most one subprocess, not N).
 *
 * On any failure (CLI missing, non-zero exit, timeout, bad JSON) the
 * function resolves to an empty Map — callers fall back to the
 * filesystem-only view of the fleet rather than 500-ing the dashboard.
 */
export async function getCliAgentMapCached(): Promise<
  Map<string, CliAgentEntry>
> {
  const now = Date.now();
  if (_cliCacheEntry && now - _cliCacheEntry.ts < CLI_CACHE_TTL_MS) {
    return _cliCacheEntry.promise;
  }

  const promise = (async () => {
    const parsed = await runCliJson<CliAgentEntry[]>(
      "openclaw agents list --json",
      {
        timeoutMs: CLI_TIMEOUT_MS,
        cwd: OPENCLAW_DIR,
        label: CLI_LABEL,
      },
    );
    const map = new Map<string, CliAgentEntry>();
    if (Array.isArray(parsed)) {
      for (const a of parsed) {
        if (a && typeof a.id === "string") map.set(a.id, a);
      }
    }
    return map;
  })();

  _cliCacheEntry = { promise, ts: now };
  return promise;
}

/** Test-only: drop the cache so TTL behaviour can be asserted deterministically. */
export function __resetCliAgentCacheForTests(): void {
  _cliCacheEntry = null;
}

/**
 * Discover skills by scanning the agent's skills directory
 */
function discoverAgentSkills(workspace: string): string[] {
  const skillsDir = join(workspace, "skills");
  const skills: string[] = [];

  if (!existsSync(skillsDir)) {
    return skills;
  }

  try {
    const entries = readdirSync(skillsDir, { withFileTypes: true });
    for (const entry of entries) {
      // Accept both directories and symlinks (which may point to directories)
      if (entry.isDirectory() || entry.isSymbolicLink()) {
        const skillMdPath = join(skillsDir, entry.name, "SKILL.md");
        if (existsSync(skillMdPath)) {
          skills.push(entry.name);
        }
      }
    }
  } catch (error) {
    console.error("[agent-ops] Error scanning skills directory:", error);
  }

  return skills;
}

export interface AgentInfo {
  id: string;
  name: string;
  emoji: string;
  color: string;
  status: "working" | "idle" | "error" | "paused" | "online" | "offline";
  model: string;
  workspace?: string;
  currentTask?: string;
  lastActivity?: string;
  tokensUsed: number;
  sessionCount: number;
  activeSessions: number;
  botToken?: string;
  allowAgents?: string[];
  allowAgentsDetails?: { id: string; name: string; emoji: string; color: string }[];
  dmPolicy?: string;
  mood?: AgentMood;
  skills?: string[];
}

// Hardcoded agent name mappings for known agents
const AGENT_NAME_MAPPINGS: Record<string, string> = {
  main: "Alfred (CEO Agent)",
  coder: "Coder",
  security: "Security",
  research: "Research",
  devops: "DevOps",
  qa_tester: "QA Tester",
  "qa-tester": "QA Tester",
  opencode: "OpenCode",
  "alfred-coder": "Alfred Coder",
  "code-security": "Code Security",
  "code-qa-tester": "Code QA Tester",
};

// Hardcoded skills for known agents
const AGENT_SKILL_MAPPINGS: Record<string, string[]> = {
  main: [], // Skills del workspace principal (se descubren dinámicamente)
  coder: ["coder-brainstorming", "coder-writing-plans", "coder-plan-reviewer", "coder-tdd"],
  security: ["security-audit-pipeline"],
  qa_tester: ["coder-brainstorming", "coder-writing-plans", "coder-plan-reviewer"],
  "qa-tester": ["coder-brainstorming", "coder-writing-plans", "coder-plan-reviewer"],
  research: [],
  devops: ["devops", "ci-cd", "pre-flight-check", "config-validator", "tmux", "n8n-workflow-automation"],
  opencode: ["sdd-design", "sdd-spec", "sdd-tasks", "sdd-apply", "sdd-verify", "sdd-archive"],
  "alfred-coder": ["sdd-apply", "sdd-spec"],
  "code-security": ["security-audit-pipeline"],
  "code-qa-tester": ["sdd-verify"],
};

export interface AgentMood {
  agentId: string;
  mood: (typeof AGENT_MOOD)[keyof typeof AGENT_MOOD];
  emoji: string;
  streak: number;
  energyLevel: number;
  lastCalculated: string;
}

const AGENT_STATUS = {
  working: "working",
  idle: "idle",
  error: "error",
  paused: "paused",
  online: "online",
  offline: "offline",
} as const;

export type AgentStatusValue = (typeof AGENT_STATUS)[keyof typeof AGENT_STATUS];

export interface AgentStatusEntry {
  id: string;
  name: string;
  status: AgentStatusValue;
  lastActivity?: string;
  activeSessions: number;
  currentTask?: string;
}

// Status classification windows:
// - < 2 min ago → "online" (actively working right now, sitting at desk)
// - 2 min - 30 min → "idle" (available, walking around office)
// - > 30 min → "offline" (not in office)
const ONLINE_WINDOW_MS = 2 * 60 * 1000; // 2 minutes - active right now
const IDLE_WINDOW_MS = 30 * 60 * 1000; // 30 minutes - still available

interface SessionFreshness {
  latestActivity?: string;
  freshSessions: number;
}

async function loadSessionFreshnessByAgent(): Promise<Map<string, SessionFreshness>> {
  const freshnessByAgent = new Map<string, SessionFreshness>();

  try {
    const sessionsSource = await getOpenClawSessionsTelemetry();

    if (sessionsSource.degraded.length > 0) {
      console.warn(
        "[agent-ops] Session telemetry degraded while computing freshness:",
        sessionsSource.degraded.map((entry) => entry.message).join(" | "),
      );
    }

    sessionsSource.sessions.forEach((session) => {
      freshnessByAgent.set(session.id, {
        freshSessions: session.freshSessions,
        latestActivity: session.latestActivity,
      });
    });
  } catch (error) {
    console.warn("[agent-ops] Unable to read OpenClaw sessions for status freshness:", error);
  }

  return freshnessByAgent;
}

/**
 * Cached session freshness with 10-second TTL.
 * Avoids spawning the `openclaw sessions` CLI subprocess on every request.
 */
const cachedSessionFreshness = createAsyncCache<Map<string, SessionFreshness>>({
  ttlMs: 10_000,
  compute: loadSessionFreshnessByAgent,
});

function classifyAgentStatus(lastActivity: string | undefined, activeSessions: number): AgentStatusValue {
  if (activeSessions > 0) {
    debugLog(`[agent-ops] ${lastActivity ? 'agent' : 'unknown'}: working (activeSessions=${activeSessions})`);
    return AGENT_STATUS.working;
  }

  if (lastActivity) {
    const lastActivityTime = new Date(lastActivity).getTime();
    if (!Number.isNaN(lastActivityTime)) {
      const ageMs = Date.now() - lastActivityTime;
      debugLog(`[agent-ops] ${lastActivity}: age=${ageMs}ms, onlineWindow=${ONLINE_WINDOW_MS}ms`);
      if (ageMs < ONLINE_WINDOW_MS) {
        return AGENT_STATUS.online;
      }
      if (ageMs < IDLE_WINDOW_MS) {
        return AGENT_STATUS.idle;
      }
    }
  }

  debugLog(`[agent-ops] agent: offline (no activity)`);
  return AGENT_STATUS.offline;
}

/**
 * Discover external agents (e.g., OpenCode) that live outside OpenClaw's agent directory.
 * These agents have their own config files and are injected into AMC's agent list.
 */
function discoverExternalAgents(existingIds: Set<string>): AgentInfo[] {
  const external: AgentInfo[] = [];

  // Discover OpenCode from ~/.config/opencode/config.json
  const opencodeConfigPath = join(HOME_DIR, ".config/opencode/config.json");
  if (!existingIds.has("opencode") && existsSync(opencodeConfigPath)) {
    try {
      const config = JSON.parse(readFileSync(opencodeConfigPath, "utf-8"));
      const _opencodeDefaults = getAgentDefaults("opencode");
      const allowAgents = ["alfred-coder", "code-security", "code-qa-tester"];
      const allowAgentsDetails = allowAgents.map((subId) => {
        const subDefaults = getAgentDefaults(subId, subId);
        return {
          id: subId,
          name: AGENT_NAME_MAPPINGS[subId] || subId,
          emoji: subDefaults.emoji,
          color: subDefaults.color,
        };
      });

      external.push({
        id: "opencode",
        name: AGENT_NAME_MAPPINGS["opencode"] || "OpenCode",
        emoji: "⚡",
        color: "#f59e0b",
        status: "offline" as const,
        model: getModelDisplayName(config.model || "zai-custom/glm-5.1"),
        tokensUsed: 0,
        sessionCount: 0,
        activeSessions: 0,
        workspace: join(HOME_DIR, ".config/opencode"),
        allowAgents,
        allowAgentsDetails,
        skills: AGENT_SKILL_MAPPINGS["opencode"] || [],
      });
    } catch {
      // Config unreadable, skip
    }
  }

  return external;
}

/**
 * Load agents from openclaw.json configuration
 */
function loadAgentsFromConfig(
  cliAgentMap: Map<string, CliAgentEntry> = new Map(),
): AgentInfo[] {
  // Primary: filesystem discovery from ~/.openclaw/agents/<id>/
  const agentsDir = join(OPENCLAW_DIR, "agents");
  if (existsSync(agentsDir)) {
    try {
      const entries = readdirSync(agentsDir, { withFileTypes: true });
      const agentDirs = entries.filter(
        (e) => e.isDirectory() && !e.name.startsWith(".")
      );

      if (agentDirs.length > 0) {
        // CLI enrichment data is passed in by the caller (getCliAgentMapCached)
        // — we never spawn the subprocess inline here. This keeps the event
        // loop free and lets concurrent renders share a single CLI call.

        // Read openclaw.json to extract allowAgents for hierarchy
        const configAllowAgentsMap = new Map<string, { allowAgents: string[]; allowAgentsDetails: { id: string; name: string; emoji: string; color: string }[] }>();
        try {
          const configPath = join(OPENCLAW_DIR, "openclaw.json");
          if (existsSync(configPath)) {
            const config = JSON.parse(readFileSync(configPath, "utf-8"));
            const agentsList = config.agents?.list || [];
            for (const agent of agentsList) {
              const allowAgents: string[] = agent.subagents?.allowAgents || [];
              const allowAgentsDetails = allowAgents.map((subId: string) => {
                const subDefaults = getAgentDefaults(subId, subId);
                return {
                  id: subId,
                  name: subId,
                  emoji: subDefaults.emoji,
                  color: subDefaults.color,
                };
              });
              configAllowAgentsMap.set(agent.id, { allowAgents, allowAgentsDetails });
            }
          }
        } catch {
          // Config unavailable, proceed without allowAgents
        }

        const openClawAgents = agentDirs.map((dir) => {
          const id = dir.name;
          const cliData = cliAgentMap.get(id);
          const defaults = getAgentDefaults(id, cliData?.identityName);

          // Determine workspace
          let workspace = cliData?.workspace || join(OPENCLAW_DIR, "workspace");
          const wsPath = join(OPENCLAW_DIR, `workspace-${id}`);
          if (existsSync(wsPath)) {
            workspace = wsPath;
          }

          // Discover skills from workspace directory
          const discoveredSkills = discoverAgentSkills(workspace);
          
          // Combine discovered skills with hardcoded skills
          const hardcodedSkills = AGENT_SKILL_MAPPINGS[id] || [];
          const allSkills = [...new Set([...discoveredSkills, ...hardcodedSkills])];

          // Get allowAgents from openclaw.json config
          const configAllowAgents = configAllowAgentsMap.get(id);

          return {
            id,
            name: AGENT_NAME_MAPPINGS[id] || cliData?.identityName || id,
            emoji: defaults.emoji,
            color: defaults.color,
            status: "offline" as const,
            model: getModelDisplayName(cliData?.model) || "unknown",
            tokensUsed: 0,
            sessionCount: 0,
            activeSessions: 0,
            workspace,
            allowAgents: configAllowAgents?.allowAgents,
            allowAgentsDetails: configAllowAgents?.allowAgentsDetails,
            skills: allSkills,
          };
        });

        // Append external agents (e.g., OpenCode) that live outside OpenClaw
        const existingIds = new Set(openClawAgents.map((a) => a.id));
        const externalAgents = discoverExternalAgents(existingIds);

        return [...openClawAgents, ...externalAgents];
      }
    } catch (error) {
      console.error("[agent-ops] Error scanning agents directory:", error);
      // Fall through to config-based loading
    }
  }

  // Fallback: openclaw.json agents.list (legacy)
  const configPath = join(OPENCLAW_DIR, "openclaw.json");
  if (!existsSync(configPath)) {
    console.warn("[agent-ops] openclaw.json not found at", configPath);
    return [];
  }

  try {
    const config = JSON.parse(readFileSync(configPath, "utf-8"));
    const agentsList = config.agents?.list || [];

    const configAgents = agentsList.map((agent: {
      id: string;
      name?: string
      model?: string
      skills?: string[]
      workspace?: string
      subagents?: { allowAgents?: string[] };
    }) => {
      const defaults = getAgentDefaults(agent.id, agent.name);
      const allowAgents = agent.subagents?.allowAgents || [];
      const workspace = agent.workspace || join(OPENCLAW_DIR, "workspace", agent.id);

      const allowAgentsDetails = allowAgents.map((subId: string) => {
        const subDefaults = getAgentDefaults(subId, subId);
        return {
          id: subId,
          name: subId,
          emoji: subDefaults.emoji,
          color: subDefaults.color,
        };
      });

      const discoveredSkills = discoverAgentSkills(workspace);
      const configSkills = agent.skills || [];
      const hardcodedSkills = AGENT_SKILL_MAPPINGS[agent.id] || [];
      const allSkills = [...new Set([...discoveredSkills, ...configSkills, ...hardcodedSkills])];

      return {
        id: agent.id,
        name: AGENT_NAME_MAPPINGS[agent.id] || agent.name || agent.id,
        emoji: defaults.emoji,
        color: defaults.color,
        status: "offline" as const,
        model: getModelDisplayName(agent.model) || "unknown",
        tokensUsed: 0,
        sessionCount: 0,
        activeSessions: 0,
        workspace,
        allowAgents,
        allowAgentsDetails,
        skills: allSkills,
      };
    });

    // Append external agents (e.g., OpenCode) in fallback path too
    const existingIds = new Set<string>(configAgents.map((a: AgentInfo) => a.id));
    const externalAgents = discoverExternalAgents(existingIds);

    return [...configAgents, ...externalAgents];
  } catch (error) {
    console.error("[agent-ops] Error loading agents from config:", error);
    return [];
  }
}

/**
 * Calculate mood for an agent from a pre-fetched list of activities.
 *
 * This avoids the N+1 problem — instead of querying the DB per-agent,
 * we filter from the already-loaded activities dataset.
 */
function calculateMoodFromActivities(
  id: string,
  agentActivities: Array<{ status: string }>
): AgentMood {
  const activityCount = agentActivities.length;
  const errorCount = agentActivities.filter((a) => a.status === "error").length;
  const successCount = agentActivities.filter((a) => a.status === "success").length;

  let mood: AgentMood["mood"];
  let emoji: string;
  let streak: number;
  let energyLevel: number;

  if (errorCount > successCount) {
    mood = "frustrated";
    emoji = "😤";
    streak = 0;
    energyLevel = 30;
  } else if (activityCount > 5) {
    mood = "busy";
    emoji = "🏃";
    streak = successCount;
    energyLevel = 70;
  } else if (activityCount >= 3) {
    mood = "productive";
    emoji = "💪";
    streak = activityCount;
    energyLevel = 90;
  } else {
    mood = "content";
    emoji = "😊";
    streak = 1;
    energyLevel = 60;
  }

  return {
    agentId: id,
    mood,
    emoji,
    streak,
    energyLevel,
    lastCalculated: new Date().toISOString(),
  };
}

/**
 * Get all registered agents
 */
function getPersistedAgentEntries(): AgentInfo[] {
  return getPersistedCustomAgents().map((agent) => ({
    id: agent.id,
    name: agent.name,
    emoji: agent.emoji,
    color: agent.color,
    status: AGENT_RUNTIME_STATUS.idle,
    model: agent.model,
    workspace: agent.workspace,
    tokensUsed: 0,
    sessionCount: 0,
    activeSessions: 0,
  }));
}

function buildMergedAgentMap(
  cliAgentMap: Map<string, CliAgentEntry> = new Map(),
): Map<string, AgentInfo> {
  const merged = new Map<string, AgentInfo>();

  for (const agent of loadAgentsFromConfig(cliAgentMap)) {
    merged.set(agent.id, agent);
  }

  for (const agent of getPersistedAgentEntries()) {
    if (!merged.has(agent.id)) {
      merged.set(agent.id, agent);
    }
  }

  // Ensure virtual/external agents are included
  const existingIds = new Set<string>(Array.from(merged.keys()));
  for (const agent of discoverExternalAgents(existingIds)) {
    if (!merged.has(agent.id)) {
      merged.set(agent.id, agent);
    }
  }

  return merged;
}

export async function getAgents(): Promise<OperationResult<AgentInfo[]>> {
  try {
    // Fetch CLI enrichment ONCE per TTL window (60s). This used to spawn
    // a synchronous `openclaw agents list` subprocess on every call,
    // blocking the event loop ~5s and breaking SPA routing.
    const cliAgentMap = await getCliAgentMapCached();
    const agentsById = buildMergedAgentMap(cliAgentMap);
    const allAgents = Array.from(agentsById.values());

    // Get activities ONCE for all agents — avoids N+1
    const activitiesResult = getActivities({ limit: 1000, sort: "newest" });
    const recentActivities = activitiesResult.activities;

    // Calculate stats for each agent using the shared dataset
    for (const agent of allAgents) {
      const agentActivities = recentActivities.filter(
        (a) => a.agent === agent.id || (a.agent?.toLowerCase().includes(agent.id.toLowerCase()))
      );

      // Session count = total activities
      agent.sessionCount = agentActivities.length;

      // Active sessions = running status
      agent.activeSessions = agentActivities.filter(
        (a) => a.status === "running"
      ).length;

      // Tokens used = sum of tokens_used
      agent.tokensUsed = agentActivities.reduce(
        (sum, a) => sum + (a.tokens_used || 0),
        0
      );

      // Last activity
      agent.lastActivity =
        agentActivities.length > 0
          ? agentActivities[0].timestamp
          : undefined;

      // Determine status based on activities
      if (agent.activeSessions > 0) {
        agent.status = "working";
      } else if (agentActivities.length > 0) {
        const lastActivityTime = new Date(agentActivities[0].timestamp).getTime();
        const fiveMinutesAgo = Date.now() - 5 * 60 * 1000;
        agent.status = lastActivityTime > fiveMinutesAgo ? "online" : "idle";
      }

      // Calculate mood from already-fetched activities (no extra DB query)
      const mood = calculateMoodFromActivities(agent.id, agentActivities);
      agent.mood = mood;

      // Apply status override if present
      const statusOverride = getPersistedStatusOverride(agent.id);
      if (statusOverride) {
        agent.status = statusOverride.status;
        if (statusOverride.currentTask !== undefined) {
          agent.currentTask = statusOverride.currentTask;
        }
        if (statusOverride.lastActivity) {
          agent.lastActivity = statusOverride.lastActivity;
        }
      }

      agentsById.set(agent.id, agent);
    }

    return { success: true, data: Array.from(agentsById.values()) };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to get agents",
    };
  }
}

/**
 * Get normalized agent status list for UI polling
 */
export async function getAgentStatusList(): Promise<OperationResult<AgentStatusEntry[]>> {
  try {
    const cliAgentMap = await getCliAgentMapCached();
    const agentsById = buildMergedAgentMap(cliAgentMap);
    const allAgents = Array.from(agentsById.values());
    const activitiesResult = getActivities({ limit: 1000, sort: "newest" });
    const recentActivities = activitiesResult.activities;
    const sessionFreshnessByAgent = await cachedSessionFreshness.get() ?? new Map<string, SessionFreshness>();

    debugLog(`[agent-ops] getAgentStatusList: ${allAgents.length} agents loaded, ${recentActivities.length} activities found`);
    debugLog(`[agent-ops] Agent IDs from config:`, allAgents.map(a => a.id));
    if (recentActivities.length > 0) {
      debugLog(`[agent-ops] Recent activity agents:`, [...new Set(recentActivities.map(a => a.agent))].filter(Boolean));
    }

    const statuses = allAgents.map((agent) => {
      const agentActivities = recentActivities.filter(
        (activity) => activity.agent === agent.id || activity.agent?.toLowerCase().includes(agent.id.toLowerCase())
      );
      const runningActivities = agentActivities.filter((activity) => activity.status === "running").length;
      const sessionFreshness = sessionFreshnessByAgent.get(agent.id);
      const activeSessions = Math.max(runningActivities, sessionFreshness?.freshSessions || 0);

      const activityTimestamp = agentActivities.length > 0 ? agentActivities[0].timestamp : undefined;
      const sessionTimestamp = sessionFreshness?.latestActivity;
      const lastActivity = activityTimestamp && sessionTimestamp
        ? (new Date(activityTimestamp).getTime() > new Date(sessionTimestamp).getTime() ? activityTimestamp : sessionTimestamp)
        : activityTimestamp || sessionTimestamp;

      debugLog(`[agent-ops] ${agent.id}: ${agentActivities.length} activities, lastActivity=${lastActivity}, activeSessions=${activeSessions}`);

      const statusOverride = getPersistedStatusOverride(agent.id);
      const status = statusOverride?.status || classifyAgentStatus(lastActivity, activeSessions);

      return {
        id: agent.id,
        name: agent.name,
        status,
        lastActivity,
        activeSessions,
      };
    });

    debugLog(`[agent-ops] Final statuses:`, statuses.map(s => `${s.id}:${s.status}`).join(', '));

    return { success: true, data: statuses };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to get agent statuses",
    };
  }
}

/**
 * Get a single agent by ID
 */
export async function getAgentById(
  id: string
): Promise<OperationResult<AgentInfo>> {
  try {
    const agents = await getAgents();
    if (!agents.success) {
      return { success: false, error: "No agents found" };
    }

    const agent = agents.data?.find((a) => a.id === id);
    if (!agent) {
      return { success: false, error: "Agent not found" };
    }

    return { success: true, data: agent };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to get agent",
    };
  }
}

/**
 * Update agent status
 */
export async function updateAgentStatus(
  id: string,
  status: AgentInfo["status"],
  currentTask?: string
): Promise<OperationResult<AgentInfo>> {
  try {
    const agentResult = await getAgentById(id);

    if (!agentResult.success || !agentResult.data) {
      return { success: false, error: "Agent not found" };
    }

    const agent = { ...agentResult.data };

    const lastActivity = new Date().toISOString();
    setPersistedStatusOverride(id, {
      status,
      currentTask,
      lastActivity,
    });

    agent.status = status;
    if (currentTask !== undefined) {
      agent.currentTask = currentTask;
    }
    agent.lastActivity = lastActivity;

    return { success: true, data: { ...agent } };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to update status",
    };
  }
}

/**
 * Pause an agent
 */
export async function pauseAgent(id: string): Promise<OperationResult> {
  try {
    const result = await updateAgentStatus(id, "paused");

    if (!result.success) {
      return { success: false, error: result.error };
    }

    // Log the pause
    console.log(`[agent-ops] Agent ${id} paused at ${new Date().toISOString()}`);

    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to pause agent",
    };
  }
}

/**
 * Resume a paused agent
 */
export async function resumeAgent(id: string): Promise<OperationResult> {
  try {
    const agentResult = await getAgentById(id);

    if (!agentResult.success || !agentResult.data) {
      return { success: false, error: "Agent not found" };
    }

    const override = getPersistedStatusOverride(id);
    const currentStatus = override?.status || agentResult.data.status;

    if (currentStatus !== AGENT_RUNTIME_STATUS.paused) {
      return { success: false, error: "Agent is not paused" };
    }

    clearPersistedStatusOverride(id);
    const result = await updateAgentStatus(id, "idle");
    return { success: result.success };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to resume agent",
    };
  }
}

/**
 * Calculate agent mood based on recent activity
 */
export async function calculateAgentMood(
  id: string
): Promise<OperationResult<AgentMood>> {
  try {
    const agentResult = await getAgentById(id);
    if (!agentResult.success) {
      return { success: false, error: "Agent not found" };
    }

    // Get recent activities for this agent
    const result = getActivities({ limit: 100, sort: "newest" });
    const recentActivities = result.activities.filter(
      (a) => a.agent === id || a.agent?.toLowerCase().includes(id)
    );

    // Calculate mood based on activity patterns
    const activityCount = recentActivities.length;
    const errorCount = recentActivities.filter((a) => a.status === "error").length;
    const successCount = recentActivities.filter((a) => a.status === "success").length;

    // Determine mood
    let mood: AgentMood["mood"];
    let emoji: string;
    let streak: number;
    let energyLevel: number;

    if (errorCount > successCount) {
      mood = "frustrated";
      emoji = "😤";
      streak = 0;
      energyLevel = 30;
    } else if (activityCount > 5) {
      mood = "busy";
      emoji = "🏃";
      streak = successCount;
      energyLevel = 70;
    } else if (activityCount >= 3) {
      mood = "productive";
      emoji = "💪";
      streak = activityCount;
      energyLevel = 90;
    } else {
      mood = "content";
      emoji = "😊";
      streak = 1;
      energyLevel = 60;
    }

    const agentMood: AgentMood = {
      agentId: id,
      mood,
      emoji,
      streak,
      energyLevel,
      lastCalculated: new Date().toISOString(),
    };

    setPersistedMood(id, agentMood);

    return { success: true, data: agentMood };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to calculate mood",
    };
  }
}

/**
 * Get agent mood (cached or recalculate)
 */
export async function getAgentMood(
  id: string,
  forceRefresh: boolean = false
): Promise<OperationResult<AgentMood>> {
  try {
    const cached = getPersistedMood(id);

    // Return cached if fresh (< 5 minutes old)
    if (!forceRefresh && cached) {
      const cacheAge = Date.now() - new Date(cached.lastCalculated).getTime();
      if (cacheAge < 5 * 60 * 1000) {
        return { success: true, data: cached };
      }
    }

    return calculateAgentMood(id);
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to get mood",
    };
  }
}

/**
 * Register a new agent
 */
export async function registerAgent(
  id: string,
  name: string,
  model: string
): Promise<OperationResult<AgentInfo>> {
  try {
    const existingAgents = await getAgents();
    if (existingAgents.success && existingAgents.data?.some((agent) => agent.id === id)) {
      return { success: false, error: "Agent already exists" };
    }

    const defaults = getAgentDefaults(id, name);
    const agent: AgentInfo = {
      id,
      name,
      model,
      emoji: defaults.emoji,
      color: defaults.color,
      status: "idle",
      tokensUsed: 0,
      sessionCount: 0,
      activeSessions: 0,
      workspace: join(OPENCLAW_DIR, "workspace", id),
    };

    addPersistedCustomAgent({
      id,
      name,
      model,
      emoji: defaults.emoji,
      color: defaults.color,
      workspace: agent.workspace || join(OPENCLAW_DIR, "workspace", id),
      createdAt: new Date().toISOString(),
    });

    return { success: true, data: agent };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to register agent",
    };
  }
}

/**
 * unregister an agent
 */
export async function unregisterAgent(id: string): Promise<OperationResult> {
  try {
    // Don't allow unregistering the main agent
    if (id === "alfred") {
      return { success: false, error: "Cannot unregister main agent" };
    }

    const customAgents = getPersistedCustomAgents();
    const customAgent = customAgents.find((agent) => agent.id === id);
    if (!customAgent) {
      return { success: false, error: "Only custom agents can be unregistered" };
    }

    removePersistedCustomAgent(id);

    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to unregister agent",
    };
  }
}
