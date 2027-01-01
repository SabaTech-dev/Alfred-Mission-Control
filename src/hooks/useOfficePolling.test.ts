import { renderHook, act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useOfficePolling } from "./useOfficePolling";

vi.mock("@/lib/office-agents", () => ({
  fetchOfficeAgents: vi.fn(async () => []),
  fetchAgentStatuses: vi.fn(async () => new Map()),
}));

/**
 * Regression (card 41359f13 hallazgo 3): unmounting /office mid-poll aborted
 * the in-flight /api/sessions fetch, whose rejection used to surface as
 * console.error("Failed to refresh statuses/visitors") — attributed to the
 * page navigated TO (pipeline-governance in the QA capture). After the fix,
 * post-unmount rejections are silenced.
 */
describe("useOfficePolling unmount race", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("silences the refresh error when the poll rejects after unmount", async () => {
    let rejectSessions: ((e: Error) => void) | undefined;
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((_, rej) => {
      rejectSessions = rej;
    }) as unknown as Promise<Response>));

    const { unmount } = renderHook(() => useOfficePolling());
    // Let the first effect pass run until the pending /api/sessions fetch.
    await act(async () => { await Promise.resolve(); });

    unmount();
    await act(async () => {
      rejectSessions?.(new TypeError("Failed to fetch"));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(errSpy).not.toHaveBeenCalledWith(
      "Failed to refresh statuses/visitors:",
      expect.anything(),
    );
    errSpy.mockRestore();
    vi.unstubAllGlobals();
  });

  it("still logs the refresh error while mounted", async () => {
    let rejectSessions: ((e: Error) => void) | undefined;
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((_, rej) => {
      rejectSessions = rej;
    }) as unknown as Promise<Response>));

    renderHook(() => useOfficePolling());
    await act(async () => { await Promise.resolve(); });
    await act(async () => {
      rejectSessions?.(new TypeError("Failed to fetch"));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(errSpy).toHaveBeenCalledWith(
      "Failed to refresh statuses/visitors:",
      expect.anything(),
    );
    errSpy.mockRestore();
    vi.unstubAllGlobals();
  });
});
