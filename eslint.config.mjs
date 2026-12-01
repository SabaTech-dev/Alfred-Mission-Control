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
      // Adoption baseline (2026-11-30) → tightened in waves (2026-11-30 /
      // 2026-12-01): the mechanical families reached zero findings and are
      // now ERROR gates; the semantic families (no-explicit-any typed in
      // wave 4, react-hooks compiler diagnostics) remain documented
      // warnings pending dedicated refactors.
      // ------------------------------------------------------------------
      // Tightened to error on 2026-12-01 after waves 3-4 typed the backlog
      // (96 explicit anys -> 1 ambient in src/types/r3f-jsx.d.ts, exempted
      // in the block below): new explicit anys now fail the gate.
      "@typescript-eslint/no-explicit-any": "error",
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
  {
    // Ambient .d.ts shims (r3f-jsx) legitimately use any in type
    // declarations — exempt from the no-explicit-any error gate. This block
    // must stay LAST: flat config entries override earlier ones.
    files: ["src/types/**/*.d.ts"],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
];

export default eslintConfig;
