import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

/**
 * ESLint 9 flat config (eslint-config-next 16.4.6 ships native flat presets).
 *
 * Replaces the legacy `.eslintrc` setup that ESLint 9 could no longer load
 * (`npm run lint` was failing with "couldn't find eslint.config.*").
 */
const eslintConfig = [
  {
    ignores: [
      ".next/**",
      "node_modules/**",
      "out/**",
      "build/**",
      "coverage/**",
      "next-env.d.ts",
      "scripts/**",
      "public/**",
    ],
  },
  ...nextCoreWebVitals,
  ...nextTypescript,
  {
    rules: {
      // The dashboard intentionally keeps console.* breadcrumbs for prod
      // troubleshooting; per-request noise was fixed at the call sites.
      "no-console": "off",

      // ------------------------------------------------------------------
      // Adoption baseline (2026-11-30): first lint pass ever on this
      // codebase. These are downgraded to warnings so `npm run lint` is a
      // green gate today; tighten to "error" incrementally as the findings
      // are burned down.
      //   no-explicit-any (96), react-hooks/set-state-in-effect (74),
      //   react-hooks/immutability+refs+purity (~21 legacy client patterns),
      //   no-unused-vars (81 — wave 2 removed the dead imports/consts; the
      //   rest are exported symbols and forbidden-zone files),
      //   no-require-imports (intentional lazy `require()` for the
      //   node:sqlite compat layer in suggestions-*).
      // ------------------------------------------------------------------
      "@typescript-eslint/no-explicit-any": "warn",
      // Tightened to error on 2026-12-01 after wave 3 took both families to
      // zero findings: new unused vars / require() imports now fail the gate.
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/no-require-imports": "error",
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/immutability": "warn",
      "react-hooks/refs": "warn",
      "react-hooks/purity": "warn",
      "react-hooks/exhaustive-deps": "warn",
      // React Compiler adoption diagnostics on pre-existing manual
      // memoization (useAgentInspect) — structural to fix safely; revisit
      // when the hook is refactored.
      "react-hooks/preserve-manual-memoization": "warn",
    },
  },
];

export default eslintConfig;
