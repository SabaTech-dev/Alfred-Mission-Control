import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { HydrationSafeTime } from "./HydrationSafeTime";

describe("HydrationSafeTime", () => {
  const ts = new Date(Date.now() - 60_000).toISOString();

  it("renders deterministic placeholder markup (SSR-safe, no time text)", () => {
    const server = renderToString(<HydrationSafeTime date={ts} />);
    expect(server).toContain("—");
    // No time-dependent text in SSR HTML -> client first render cannot diverge
    // from server markup (React error #418 impossible by construction).
    expect(server).not.toMatch(/ago|now|:\d{2}:/);
  });

  it("renders distance text after mount", async () => {
    const el = render(<HydrationSafeTime date={ts} />);
    await new Promise((r) => setTimeout(r, 0));
    expect(el.container.innerHTML).not.toContain("—");
    expect(el.container.textContent).toMatch(/ago|now/);
  });

  it("renders datetime mode after mount", async () => {
    const el = render(<HydrationSafeTime date={ts} mode="datetime" />);
    await new Promise((r) => setTimeout(r, 0));
    expect(el.container.textContent).toBeTruthy();
    expect(el.container.textContent).not.toBe("—");
  });

  it("renders placeholder for invalid dates", async () => {
    const el = render(<HydrationSafeTime date="not-a-date" />);
    await new Promise((r) => setTimeout(r, 0));
    expect(el.container.textContent).toBe("—");
  });
});
