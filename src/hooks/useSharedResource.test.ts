import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { useSharedResource, refreshSharedResource } from "./useSharedResource";

const NOTIF_PAYLOAD = { notifications: [{ id: "1" }], unreadCount: 2 };

describe("useSharedResource", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("fetches and exposes data", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => NOTIF_PAYLOAD,
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() =>
      useSharedResource<typeof NOTIF_PAYLOAD>("/api/notifications")
    );

    await waitFor(() => expect(result.current.data).toEqual(NOTIF_PAYLOAD));
    expect(result.current.error).toBeNull();
  });

  it("shares one fetch between multiple subscribers", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => NOTIF_PAYLOAD,
    });
    vi.stubGlobal("fetch", fetchMock);

    const a = renderHook(() => useSharedResource<typeof NOTIF_PAYLOAD>("/api/notifications"));
    const b = renderHook(() => useSharedResource<typeof NOTIF_PAYLOAD>("/api/notifications"));

    await waitFor(() => expect(a.result.current.data).toEqual(NOTIF_PAYLOAD));
    await waitFor(() => expect(b.result.current.data).toEqual(NOTIF_PAYLOAD));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("surfaces errors without throwing and backs off", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockRejectedValue(new Error("boom"));
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() =>
      useSharedResource<typeof NOTIF_PAYLOAD>("/api/failing")
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.error).toBeInstanceOf(Error);
    // No retry before the backoff window (base 30s).
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    // At least one backoff retry happened.
    expect(fetchMock.mock.calls.length).toBeGreaterThan(1);
  });

  it("resets error state on a later success", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValue({ ok: true, json: async () => NOTIF_PAYLOAD });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() =>
      useSharedResource<typeof NOTIF_PAYLOAD>("/api/flaky")
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.error).toBeInstanceOf(Error);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });
    expect(result.current.error).toBeNull();
    expect(result.current.data).toEqual(NOTIF_PAYLOAD);
  });

  it("refreshSharedResource refetches on demand", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => NOTIF_PAYLOAD,
    });
    vi.stubGlobal("fetch", fetchMock);

    renderHook(() => useSharedResource<typeof NOTIF_PAYLOAD>("/api/notifications"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    await refreshSharedResource("/api/notifications");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
