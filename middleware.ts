import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { validateAgentAuth, agentHasScope } from "@/lib/agent-auth";
import { jwtUtils } from "@/lib/jwt-utils";
import { isAdminRoute, isAdminFromToken } from "@/lib/role-based-access";

// Startup validation — ensures critical config is present
(() => {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    console.error(
      "❌ CRITICAL: JWT_SECRET environment variable must be set and at least 32 characters long."
    );
    throw new Error(
      "JWT_SECRET not configured correctly. This is required for secure JWT signing."
    );
  }
  console.log("✅ JWT_SECRET validated (" + secret.length + " characters)");
})();

// Routes that never require authentication
const PUBLIC_ROUTES = new Set(["/login"]);

// API routes that are always public (minimal surface)
const PUBLIC_API_ROUTES = new Set([
  "/api/auth/login",
  "/api/auth/logout",
  "/api/health",
]);


// F-AMC-4: critical prefixes are default-deny for agent keys. The agent must
// hold the named scope in AGENT_KEY_SCOPES; browser sessions are unaffected.
const AGENT_SCOPED_PREFIXES: Array<{ prefix: string; scope: string }> = [
  { prefix: "/api/terminal", scope: "terminal" },
  { prefix: "/api/files", scope: "files" },
  { prefix: "/api/gateway", scope: "gateway" },
  { prefix: "/api/openclaw", scope: "gateway" },
];

function requiredAgentScope(pathname: string): string | null {
  const match = AGENT_SCOPED_PREFIXES.find(({ prefix }) =>
    matchesPrefix(pathname, [prefix])
  );
  return match ? match.scope : null;
}

// API routes requiring agent credentials ONLY (no browser session).
// Keep this list narrow and specific: several dashboard pages call the
// operational APIs below via authenticated browser session.
const AGENT_ONLY_API_PREFIXES = [
  "/api/heartbeat/tasks",
];

// API routes allowing agent credentials OR authenticated browser session
const AGENT_OR_SESSION_API_PREFIXES = [
  "/api/config",
  "/api/cron",
  "/api/collect-usage",
  "/api/terminal",
  "/api/subagents",
  "/api/handoffs",
  "/api/logs",
  "/api/sessions",
  "/api/heartbeat",
  "/api/agents",
  "/api/files",
  "/api/openclaw",
  "/api/reports",
  "/api/wiki",
  "/api/skills",
  "/api/integrations",
  "/api/notifications",
  "/api/projects",
  "/api/learning",
  "/api/media",
  "/api/activities",
  "/api/costs",
  "/api/chat",
  "/api/memory",
  "/api/memories",
  "/api/pipeline",
  "/api/kanban",
  "/api/gateway",
  "/api/system",
  "/api/telemetry",
  "/api/performance",
  "/api/analytics",
  "/api/browse",
  "/api/catalog",
  "/api/search",
  "/api/suggestions",
  "/api/tasks",
  "/api/actions",
  "/api/journal",
  "/api/models",
  "/api/pricing",
  "/api/weather",
  "/api/office",
  "/api/notepad",
  "/api/morning",
  "/api/realtime",
  "/api/git",
  "/api/live",
];

// F-D: prefix matching is per-segment — "/api/config" must not match "/api/configx"
function matchesPrefix(pathname: string, prefixes: string[]): boolean {
  return prefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(prefix + "/")
  );
}

function extractToken(request: NextRequest): string | null {
  // Check Authorization header first
  const authHeader = request.headers.get("Authorization");
  if (authHeader?.startsWith("Bearer ")) {
    return authHeader.slice(7);
  }
  // Fall back to cookie (set by login API)
  return request.cookies.get("auth_token")?.value ?? null;
}

async function isAuthenticated(request: NextRequest): Promise<boolean> {
  const token = extractToken(request);
  if (!token) {
    return false;
  }
  return jwtUtils.isValidToken(token);
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Always allow public pages (login)
  if (PUBLIC_ROUTES.has(pathname)) {
    return NextResponse.next();
  }

  // Always allow explicit public API routes
  if (PUBLIC_API_ROUTES.has(pathname)) {
    return NextResponse.next();
  }


  // Agent-only API routes must use explicit agent credentials
  if (matchesPrefix(pathname, AGENT_ONLY_API_PREFIXES)) {
    const agentId = validateAgentAuth(request);

    if (!agentId) {
      return NextResponse.json(
        {
          error: "Unauthorized",
          message: "Valid X-Agent-Id and X-Agent-Key headers required",
        },
        { status: 401 }
      );
    }

    return NextResponse.next();
  }

  // Kanban agent endpoints allow either agent headers or authenticated session
  if (matchesPrefix(pathname, AGENT_OR_SESSION_API_PREFIXES)) {
    const agentId = validateAgentAuth(request);
    if (agentId) {
      const requiredScope = requiredAgentScope(pathname);
      if (requiredScope && !agentHasScope(agentId, requiredScope)) {
        return NextResponse.json(
          {
            error: "Forbidden",
            message: `Agent key lacks required scope: ${requiredScope}`,
          },
          { status: 403 }
        );
      }
      return NextResponse.next();
    }

    if (!(await isAuthenticated(request))) {
      return NextResponse.json(
        {
          error: "Unauthorized",
          message: "Valid X-Agent-Id and X-Agent-Key headers or authenticated session required",
        },
        { status: 401 }
      );
    }

    return NextResponse.next();
  }

  // Check authentication
  if (!(await isAuthenticated(request))) {
    // For API routes: return 401 JSON
    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        { error: "Unauthorized", message: "Authentication required" },
        { status: 401 }
      );
    }

    // For page routes: redirect to login
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("from", pathname);
    return NextResponse.redirect(loginUrl);
  }

  // Check admin access for admin routes
  if (isAdminRoute(pathname)) {
    const token = jwtUtils.getTokenFromRequest(request);
    if (!token) {
      return NextResponse.json(
        { error: "Forbidden", message: "Admin access required" },
        { status: 403 }
      );
    }

    const isAdmin = await isAdminFromToken(token);
    if (!isAdmin) {
      // For API routes: return 403 JSON
      if (pathname.startsWith("/api/")) {
        return NextResponse.json(
          { error: "Forbidden", message: "Admin access required" },
          { status: 403 }
        );
      }

      // For page routes: redirect to 403
      return NextResponse.redirect(new URL("/forbidden", request.url));
    }
  }

  return NextResponse.next();
}

export const config = {
  // F-C: exclude only real static asset suffixes, not any path containing a dot
  // (the old `.*\..*` matcher would have left future dotted paths unguarded).
  matcher: [
    "/((?!_next/static|_next/image|_next/webpack|unicode-font-resolver(?:/.*)?|favicon\\.ico|.*\\.(?:js|css|mjs|map|ico|png|jpe?g|gif|svg|webp|avif|bmp|woff2?|ttf|otf|eot|txt|xml|wasm|mp4|webm|mp3|ogg|pdf)$).*)",
  ],
};
