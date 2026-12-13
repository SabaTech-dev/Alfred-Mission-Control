import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** @type {import('next').NextConfig} */
const nextConfig = {
  // M-1: Remove x-powered-by header
  poweredByHeader: false,

  typescript: {
    // Type errors fail the build again (tree reached 0 tsc errors on
    // 2026-11-30; TS 6.0.3 aligned with Next's supported range).
    ignoreBuildErrors: false,
  },

  outputFileTracingRoot: __dirname,
  // Canonical route redirect (audit b7cc4088): /activities duplicated
  // /activity in the UX; redirect permanently so the duplicate disappears.
  async redirects() {
    return [
      {
        source: "/activities",
        destination: "/activity",
        permanent: true,
      },
    ];
  },
  // Avoid NFT tracing the entire workspace via dynamic fs reads in API routes
  outputFileTracingExcludes: [
    '../reports/**/*',
    '../memory/**/*',
    '../output/**/*',
    '../scripts/**/*',
    '../docs/**/*',
    '../skills/**/*',
  ],
  allowedDevOrigins: [
    "100.84.105.74",
    "127.0.0.1",
    "localhost",
    "jokerserver.tail30eb25.ts.net",
    "*.tail30eb25.ts.net",
    "192.168.1.39",
    "100.80.144.13",
  ],
  serverExternalPackages: ["better-sqlite3"],
  turbopack: {
    resolveAlias: {
      // Ensure better-sqlite3 is resolved as a native module
    },
  },
  webpack: (config, { isServer }) => {
    if (isServer) {
      // Mark better-sqlite3 as external so it's loaded natively, not bundled
      config.externals = config.externals || [];
      if (Array.isArray(config.externals)) {
        config.externals.push('better-sqlite3');
      }
    }
    return config;
  },

  // Security headers (redundant with Traefik, added for defense in depth)
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=31536000; includeSubDomains; preload'
          },
          {
            key: 'X-Frame-Options',
            value: 'SAMEORIGIN'
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff'
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin'
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=(), payment=()'
          },
          {
            key: 'Content-Security-Policy',
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-eval' 'unsafe-inline' blob:",
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: blob:",
              "font-src 'self' data:",
              "connect-src 'self' ws: wss:",
              // D1: the 3D office spawns its worker from a blob: URL
              "worker-src 'self' blob:",
              "frame-ancestors 'none'",
              "base-uri 'self'",
              "form-action 'self'",
            ].join('; ')
          }
        ]
      }
    ]
  }
};

export default nextConfig;
