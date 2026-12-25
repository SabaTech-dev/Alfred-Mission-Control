import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { getClientIp, isTrustedProxy } from "./rate-limiter";
import type { NextRequest } from "next/server";

// Minimal NextRequest stand-in: only headers + optional socket fields are used.
function makeRequest(
  headers: Record<string, string>,
  remoteAddress?: string,
): NextRequest {
  const req = {
    headers: new Headers(headers),
    ...(remoteAddress !== undefined ? { remoteAddress } : {}),
  };
  return req as unknown as NextRequest;
}

describe("getClientIp (AMC-S1 XFF fix)", () => {
  const savedProxies = process.env.TRUSTED_PROXIES;
  afterEach(() => {
    if (savedProxies === undefined) delete process.env.TRUSTED_PROXIES;
    else process.env.TRUSTED_PROXIES = savedProxies;
  });

  it("ignores XFF entirely when no trusted proxy is configured (spoof attempt)", () => {
    delete process.env.TRUSTED_PROXIES;
    const req = makeRequest(
      { "x-forwarded-for": "1.2.3.4" },
      "203.0.113.99",
    );
    expect(getClientIp(req)).toBe("203.0.113.99");
  });

  it("ignores X-Real-IP when no trusted proxy is configured", () => {
    delete process.env.TRUSTED_PROXIES;
    const req = makeRequest({ "x-real-ip": "6.6.6.6" }, "203.0.113.99");
    expect(getClientIp(req)).toBe("203.0.113.99");
  });

  it("uses XFF only when the socket remote is a trusted proxy (exact IP)", () => {
    process.env.TRUSTED_PROXIES = "10.0.0.5";
    const req = makeRequest(
      { "x-forwarded-for": "198.51.100.7" },
      "10.0.0.5",
    );
    expect(getClientIp(req)).toBe("198.51.100.7");
  });

  it("uses XFF when the socket remote is inside a trusted CIDR", () => {
    process.env.TRUSTED_PROXIES = "10.0.0.0/8";
    const req = makeRequest(
      { "x-forwarded-for": "198.51.100.7" },
      "::ffff:10.1.2.3",
    );
    expect(getClientIp(req)).toBe("198.51.100.7");
  });

  it("walks XFF right-to-left and rejects a spoofed first hop injected by the client", () => {
    // Client sent XFF: 1.2.3.4 ; trusted proxy appended real client 198.51.100.7
    process.env.TRUSTED_PROXIES = "10.0.0.5";
    const req = makeRequest(
      { "x-forwarded-for": "1.2.3.4, 198.51.100.7" },
      "10.0.0.5",
    );
    expect(getClientIp(req)).toBe("198.51.100.7");
  });

  it("falls back to the trusted proxy's own address when all XFF hops are trusted", () => {
    process.env.TRUSTED_PROXIES = "10.0.0.5";
    const req = makeRequest(
      { "x-forwarded-for": "10.0.0.5, 10.0.0.5" },
      "10.0.0.5",
    );
    expect(getClientIp(req)).toBe("10.0.0.5");
  });

  it("returns a constant non-spoofable key when no socket info and no trusted proxy (AC2: no global 'unknown')", () => {
    delete process.env.TRUSTED_PROXIES;
    const req = makeRequest({ "x-forwarded-for": "9.9.9.9" });
    expect(getClientIp(req)).toBe("direct-unproxied");
    // key must not vary with client-supplied headers
    const req2 = makeRequest({ "x-forwarded-for": "8.8.8.8" });
    expect(getClientIp(req2)).toBe(getClientIp(req));
  });

  it("lockout keys are independent: attacker cannot lock a legitimate client (AC2)", () => {
    process.env.TRUSTED_PROXIES = "10.0.0.5";
    // Attacker spoofs many different XFF values direct to the server (bypassing proxy)
    const attacker = makeRequest(
      { "x-forwarded-for": "1.1.1.1" },
      "203.0.113.50",
    );
    expect(getClientIp(attacker)).toBe("203.0.113.50");
    // Legit user through the proxy keeps its real IP key
    const legit = makeRequest(
      { "x-forwarded-for": "198.51.100.7" },
      "10.0.0.5",
    );
    expect(getClientIp(legit)).toBe("198.51.100.7");
    expect(getClientIp(attacker)).not.toBe(getClientIp(legit));
  });

  it("strips IPv4-mapped IPv6 prefix from remote address", () => {
    delete process.env.TRUSTED_PROXIES;
    const req = makeRequest({}, "::ffff:203.0.113.10");
    expect(getClientIp(req)).toBe("203.0.113.10");
  });
});

describe("isTrustedProxy", () => {
  const saved = process.env.TRUSTED_PROXIES;
  afterEach(() => {
    if (saved === undefined) delete process.env.TRUSTED_PROXIES;
    else process.env.TRUSTED_PROXIES = saved;
  });

  beforeEach(() => {
    process.env.TRUSTED_PROXIES = "10.0.0.5, 192.168.1.0/24";
  });

  it("matches exact IP", () => {
    expect(isTrustedProxy("10.0.0.5")).toBe(true);
    expect(isTrustedProxy("10.0.0.6")).toBe(false);
  });

  it("matches CIDR range", () => {
    expect(isTrustedProxy("192.168.1.77")).toBe(true);
    expect(isTrustedProxy("192.168.2.77")).toBe(false);
  });

  it("handles IPv4-mapped input", () => {
    expect(isTrustedProxy("::ffff:10.0.0.5")).toBe(true);
  });

  it("is false when unconfigured or empty", () => {
    delete process.env.TRUSTED_PROXIES;
    expect(isTrustedProxy("10.0.0.5")).toBe(false);
    process.env.TRUSTED_PROXIES = "  ";
    expect(isTrustedProxy("10.0.0.5")).toBe(false);
  });
});
