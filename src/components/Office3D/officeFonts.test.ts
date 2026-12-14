import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * Regression test (audit b7cc4088 mejora #4): /office and /pipeline-governance
 * threw 20+ console NetworkErrors because the self-hosted unicode-font-resolver
 * dataset was incomplete — missing buckets 404'd locally and troika fell back to
 * cdn.jsdelivr.net, which the CSP connect-src 'self' blocks.
 *
 * Local-first contract: every subset the app can resolve (latin, latin-ext,
 * emoji-0..9, symbols, symbols-2) must have its font-meta AND its complete
 * font-files set vendored, plus the codepoint indexes for plane0/plane1.
 */
const VENDOR = join(process.cwd(), "public", "unicode-font-resolver");
const COVERED_SUBSETS = [
  "latin",
  "latin-ext",
  "symbols",
  "symbols-2",
  ...Array.from({ length: 10 }, (_, i) => `emoji-${i}`),
];

describe("vendored unicode-font-resolver dataset (local-first)", () => {
  it("configures troika with the same-origin dataUrl (no CDN)", () => {
    const src = readFileSync(
      join(process.cwd(), "src", "components", "Office3D", "officeFonts.ts"),
      "utf8",
    );
    expect(src).toMatch(/unicodeFontsURL:\s*new URL\("\/unicode-font-resolver",\s*window\.location\.origin\)/);
    expect(src.replace(/^\s*\/\/.*$/gm, "")).not.toMatch(/cdn\.jsdelivr\.net/);
  });

  it.each(COVERED_SUBSETS)("has font-meta for subset %s", (subset) => {
    expect(existsSync(join(VENDOR, "font-meta", `${subset}.json`))).toBe(true);
  });

  it.each(COVERED_SUBSETS)(
    "has a complete font-files set for subset %s (meta typeform x style x weight)",
    (subset) => {
      const meta = JSON.parse(
        readFileSync(join(VENDOR, "font-meta", `${subset}.json`), "utf8"),
      );
      const info = meta[1];
      const files = new Set(readdirSync(join(VENDOR, "font-files", subset)));
      const missing: string[] = [];
      for (const [typeface, styles] of Object.entries(info.typeforms ?? {})) {
        for (const [style, weights] of Object.entries(
          styles as Record<string, number[]>,
        )) {
          for (const weight of weights as number[]) {
            const name = `${typeface}.${style}.${weight}.woff`;
            if (!files.has(name)) missing.push(name);
          }
        }
      }
      expect(missing).toEqual([]);
    },
  );

  it("has codepoint indexes for plane0 and plane1", () => {
    for (const plane of ["plane0", "plane1"]) {
      const dir = join(VENDOR, "codepoint-index", plane);
      expect(existsSync(dir)).toBe(true);
      expect(readdirSync(dir).length).toBeGreaterThan(0);
    }
  });

  it("keeps the vendored dataset bounded (< 15 MB)", () => {
    let total = 0;
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else total += statSync(p).size;
      }
    };
    walk(VENDOR);
    expect(total).toBeLessThan(15 * 1024 * 1024);
  });
});
