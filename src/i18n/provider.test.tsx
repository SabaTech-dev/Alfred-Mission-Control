import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { I18nProvider, useI18n } from "@/i18n/provider";

function Probe() {
  const { t, setLocale } = useI18n();

  return (
    <div>
      <p data-testid="loading-key">{t("dashboard.telemetry.loading")}</p>
      <button type="button" onClick={() => setLocale("es")}>
        switch-es
      </button>
      <button type="button" onClick={() => setLocale("en")}>
        switch-en
      </button>
    </div>
  );
}

describe("I18nProvider telemetry keys", () => {
  it("renders telemetry messages in english and spanish at runtime", () => {
    render(
      <I18nProvider>
        <Probe />
      </I18nProvider>,
    );

    expect(screen.getByTestId("loading-key")).toHaveTextContent("Loading real telemetry...");

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "switch-es" }));
    });

    expect(screen.getByTestId("loading-key").textContent).toContain("Cargando telemet");

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "switch-en" }));
    });

    expect(screen.getByTestId("loading-key")).toHaveTextContent("Loading real telemetry...");
  });
});


/**
 * Regression (card 41359f13 hallazgo 1): locale detection used a setTimeout(0)
 * macrotask that could interleave with hydration commits, switching locale
 * mid-hydration and producing React #418 text mismatches on every i18n-driven
 * view (43/45 in the 14-dic E2E with an es-ES fingerprint). The switch must
 * NOT be applied synchronously on mount, and must apply only after the
 * deferred post-paint deferral fires.
 */
describe("I18nProvider hydration-safe locale detection", () => {
  afterEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it("does not switch to the detected locale synchronously on mount", async () => {
    window.localStorage.setItem("alfred-locale", "es");
    const rafs: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      rafs.push(cb);
      return rafs.length;
    });
    vi.stubGlobal("cancelAnimationFrame", () => {});

    render(
      <I18nProvider>
        <Probe />
      </I18nProvider>,
    );

    // First (hydration-matching) render still uses the SSR locale (en).
    expect(screen.getByTestId("loading-key")).toHaveTextContent("Loading real telemetry...");

    // Flush the double-rAF deferral.
    await act(async () => {
      while (rafs.length) {
        const cb = rafs.shift() as FrameRequestCallback;
        cb(performance.now());
        await Promise.resolve();
      }
    });

    expect(screen.getByTestId("loading-key").textContent).toContain("Cargando telemet");
    vi.unstubAllGlobals();
  });
});
