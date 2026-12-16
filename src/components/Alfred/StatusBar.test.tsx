import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const mockUseSharedResource = vi.fn();
const mockRefresh = vi.fn();

vi.mock("@/hooks/useSharedResource", () => ({
  useSharedResource: (...args: unknown[]) => mockUseSharedResource(...args),
  refreshSharedResource: (...args: unknown[]) => mockRefresh(...args),
}));

import { StatusBar } from "./index";

describe("StatusBar error state", () => {
  beforeEach(() => {
    mockRefresh.mockReset();
    mockRefresh.mockResolvedValue(null);
  });

  it("hides metrics and shows inline error with icon and retry button on fetch failure", () => {
    mockUseSharedResource.mockReturnValue({
      data: null,
      error: new Error("/api/system/monitor responded 500"),
    });
    render(<StatusBar />);
    expect(screen.getByTestId("statusbar-error")).toBeTruthy();
    expect(screen.getByText(/failed to load system metrics/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: /retry/i })).toBeTruthy();
    // No metric values rendered when in error state
    expect(screen.queryByText(/GB/)).toBeNull();
    expect(screen.queryByText(/MB\/s/)).toBeNull();
  });

  it("retry button triggers refresh of the shared resource", async () => {
    mockUseSharedResource.mockReturnValue({
      data: null,
      error: new Error("/api/system/monitor responded 500"),
    });
    render(<StatusBar />);
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(mockRefresh).toHaveBeenCalledWith("/api/system/monitor");
  });

  it("does not show error UI when data is present", () => {
    mockUseSharedResource.mockReturnValue({
      data: {
        cpu: { usage: 10, cores: [], loadAvg: [] },
        ram: { total: 1, used: 0.5, free: 0.5, cached: 0 },
        disk: { total: 1, used: 0.5, free: 0.5, percent: 50 },
        network: { rx: 1, tx: 2 },
        tailscale: { active: true, ip: "1.2.3.4", devices: [] },
      },
      error: null,
    });
    render(<StatusBar />);
    expect(screen.queryByTestId("statusbar-error")).toBeNull();
    expect(screen.getByText("10%")).toBeTruthy();
  });
});
