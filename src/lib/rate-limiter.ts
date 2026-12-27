/**
 * Rate Limiter — Simple in-memory per-IP rate limiter
 *
 * Sufficient for a personal dashboard — no external dependency needed.
 * Resets on server restart (no persistence).
 */

const DEFAULT_MAX_ATTEMPTS = 10;
const DEFAULT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const DEFAULT_LOCKOUT_MS = 15 * 60 * 1000; // 15 minute lockout after max attempts
const MAX_TRACKED_KEYS = 1000; // purge stale entries beyond this (OOM guard, ported from upstream)

interface AttemptRecord {
  count: number;
  windowStart: number;
  lockedUntil?: number;
}

/**
 * In-memory rate limiter
 */
export class RateLimiter {
  private attempts = new Map<string, AttemptRecord>();

  constructor(
    private maxAttempts: number = DEFAULT_MAX_ATTEMPTS,
    private windowMs: number = DEFAULT_WINDOW_MS,
    private lockoutMs: number = DEFAULT_LOCKOUT_MS,
  ) {}

  /**
   * Check if a request from the given key (e.g. IP) is allowed.
   */
  check(key: string): { allowed: boolean; retryAfterMs?: number } {
    const now = Date.now();
    const record = this.attempts.get(key);

    if (!record) {
      return { allowed: true };
    }

    // Still locked out?
    if (record.lockedUntil && now < record.lockedUntil) {
      return { allowed: false, retryAfterMs: record.lockedUntil - now };
    }

    // Window expired — reset
    if (now - record.windowStart > this.windowMs) {
      this.attempts.delete(key);
      return { allowed: true };
    }

    // Within window, check count
    if (record.count >= this.maxAttempts) {
      // Lock out
      record.lockedUntil = now + this.lockoutMs;
      this.attempts.set(key, record);
      return { allowed: false, retryAfterMs: this.lockoutMs };
    }

    return { allowed: true };
  }

  /**
   * Record a failed attempt for the given key.
   */
  recordFailure(key: string): void {
    const now = Date.now();
    const record = this.attempts.get(key);

    if (!record || now - record.windowStart > this.windowMs) {
      if (this.attempts.size > MAX_TRACKED_KEYS) {
        this.purgeStale(now);
      }
      this.attempts.set(key, { count: 1, windowStart: now });
    } else {
      record.count += 1;
      this.attempts.set(key, record);
    }
  }

  /**
   * Evict entries whose window and lockout have both expired.
   * Ported from the upstream OOM fix: triggered when the map grows past
   * MAX_TRACKED_KEYS so abandoned keys cannot grow it unboundedly.
   * Active lockouts are preserved (security state must not be purged).
   */
  private purgeStale(now: number): void {
    for (const [key, record] of this.attempts) {
      const windowActive = now - record.windowStart <= this.windowMs;
      const lockoutActive = record.lockedUntil !== undefined && now < record.lockedUntil;
      if (!windowActive && !lockoutActive) {
        this.attempts.delete(key);
      }
    }
  }

  /**
   * Clear all attempts for the given key (e.g. on successful login).
   */
  clear(key: string): void {
    this.attempts.delete(key);
  }

  /** Wipe every tracked key (admin/test hook — AMC-S2). */
  clearAll(): void {
    this.attempts.clear();
  }

  /**
   * Get the option bag for creating a 429 response (for the Retry-After header).
   */
  getRetryAfterSeconds(retryAfterMs?: number): number {
    return Math.ceil((retryAfterMs ?? this.lockoutMs) / 1000);
  }

  /**
   * Compatibility method used by notifications route.
   * Returns remaining attempts and reset time alongside allowed state.
   */
  isAllowed(key: string): { allowed: boolean; remaining: number; resetIn: number } {
    const now = Date.now();
    const record = this.attempts.get(key);

    if (!record) {
      return { allowed: true, remaining: this.maxAttempts, resetIn: 0 };
    }

    // Still locked out?
    if (record.lockedUntil && now < record.lockedUntil) {
      const resetIn = record.lockedUntil - now;
      return { allowed: false, remaining: 0, resetIn };
    }

    // Window expired — reset
    if (now - record.windowStart > this.windowMs) {
      this.attempts.delete(key);
      return { allowed: true, remaining: this.maxAttempts, resetIn: 0 };
    }

    const remaining = this.maxAttempts - record.count;
    const resetIn = this.windowMs - (now - record.windowStart);

    if (remaining <= 0) {
      record.lockedUntil = now + this.lockoutMs;
      this.attempts.set(key, record);
      return { allowed: false, remaining: 0, resetIn: this.lockoutMs };
    }

    return { allowed: true, remaining, resetIn };
  }
}

/**
 * Singleton login rate limiter — stricter: 5 attempts per 15 min
 */
export const loginRateLimiter = new RateLimiter(5, 15 * 60 * 1000, 15 * 60 * 1000);

/**
 * Generic API rate limiter for shared use across routes (e.g. notifications).
 */
export const rateLimiter = new RateLimiter();
import type { NextRequest } from "next/server";

/**
 * AMC-S1 fix: client IP must never be taken from client-controlled headers
 * (X-Forwarded-For / X-Real-IP) unless the immediate connection comes from a
 * trusted proxy (allowlist in TRUSTED_PROXIES env, comma-separated IPs/CIDRs).
 *
 * Order of resolution:
 *  1. Socket remote address (best-effort for the Node runtime).
 *  2. If that remote is a trusted proxy AND XFF is present: walk XFF
 *     right-to-left, skipping trusted proxy hops, and return the first
 *     untrusted hop (the real client).
 *  3. Otherwise: the socket remote address itself.
 *  4. If no socket info is available at all (degraded runtime): a constant
 *     non-spoofable fallback key. It does NOT depend on any client input, so
 *     an attacker cannot forge or rotate it to escape lockout — but note this
 *     single key is shared; deployments behind a reverse proxy MUST set
 *     TRUSTED_PROXIES so real per-client IPs are used (prevents lockout
 *     sharing between an attacker and legitimate users).
 */

function normalizeIp(ip: string): string {
  const trimmed = ip.trim();
  // Strip IPv4-mapped IPv6 prefix (e.g. ::ffff:203.0.113.7)
  return trimmed.startsWith("::ffff:") ? trimmed.slice(7) : trimmed;
}

function ipv4InCidr(ip: string, cidr: string): boolean {
  const [range, bitsRaw] = cidr.split("/");
  const bits = Number(bitsRaw);
  if (!Number.isInteger(bits) || bits < 0 || bits > 32) return false;
  const toInt = (s: string): number | null => {
    const parts = s.split(".");
    if (parts.length !== 4) return null;
    let n = 0;
    for (const p of parts) {
      const v = Number(p);
      if (!Number.isInteger(v) || v < 0 || v > 255) return null;
      n = (n * 256) + v;
    }
    return n >>> 0;
  };
  const a = toInt(ip);
  const b = toInt(range);
  if (a === null || b === null) return false;
  if (bits === 0) return true;
  const mask = (0xffffffff << (32 - bits)) >>> 0;
  return ((a & mask) >>> 0) === ((b & mask) >>> 0);
}

export function isTrustedProxy(ipRaw: string | null | undefined): boolean {
  if (!ipRaw) return false;
  const ip = normalizeIp(ipRaw);
  const list = (process.env.TRUSTED_PROXIES ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (list.length === 0) return false;
  return list.some((entry) => {
    const e = normalizeIp(entry);
    if (e === ip) return true;
    if (e.includes("/") && e.includes(":") === false && ip.includes(":") === false) {
      return ipv4InCidr(ip, e);
    }
    return false;
  });
}

function getRemoteAddress(request: NextRequest): string | null {
  const req = request as unknown as Record<string, unknown>;
  const candidates: unknown[] = [
    req.ip,
    req.remoteAddress,
    (req.socket as { remoteAddress?: unknown } | undefined)?.remoteAddress,
  ];
  for (const c of candidates) {
    if (typeof c === "string" && c.length > 0) return normalizeIp(c);
  }
  return null;
}

/**
 * Extract client IP from a Next.js request. Only trusts XFF/X-Real-IP when
 * the request comes through a proxy listed in TRUSTED_PROXIES. Client-supplied
 * headers are otherwise ignored entirely (spoof-proof).
 */
export function getClientIp(request: NextRequest): string {
  const remote = getRemoteAddress(request);

  if (remote !== null && isTrustedProxy(remote)) {
    const xff = request.headers.get("x-forwarded-for");
    if (xff) {
      const hops = xff.split(",").map((h) => h.trim()).filter(Boolean);
      // Rightmost untrusted hop = closest real client behind the trusted chain.
      for (let i = hops.length - 1; i >= 0; i--) {
        if (!isTrustedProxy(hops[i])) return hops[i];
      }
    }
    return remote;
  }

  if (remote !== null) return remote;

  // Degraded runtime with no socket information: constant fallback that no
  // client header can influence (AMC-S1: prevents XFF-spoofed lockout of
  // other keys). See deploy note above about setting TRUSTED_PROXIES.
  return "direct-unproxied";
}

/** Test/admin hook: wipe every tracked key (AMC-S2 resetAgentKeyRateLimiter). */
export function clearAllLimiterKeys(limiter: RateLimiter): void {
  limiter.clearAll();
}
