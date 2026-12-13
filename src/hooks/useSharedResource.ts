"use client";

import { useEffect, useState } from "react";

/**
 * Shared polling infrastructure for dashboard-wide resources
 * (/api/system/monitor, /api/notifications).
 *
 * These endpoints are polled by chrome components (StatusBar,
 * NotificationDropdown) that mount on every view. Before this hook, each
 * mounted component fired its own fetch every 30s and logged raw errors to
 * the console, flooding it on any view where the request was slow or aborted
 * (audit b7cc4088: 6+ views, 26 console errors).
 *
 * Features:
 * - One fetch loop per URL, shared by all mounted subscribers (dedup).
 * - Module-level cache: new subscribers see data immediately.
 * - Exponential backoff on failure (30s base, 5min cap, reset on success).
 * - Failures surface via the `error` state, never spammed to the console.
 * - In-flight requests are aborted when the last subscriber unmounts.
 */

const BASE_INTERVAL_MS = 30_000;
const MAX_BACKOFF_MS = 5 * 60_000;

interface ResourceState<T> {
  data: T | null;
  error: Error | null;
  subscribers: number;
  listeners: Set<() => void>;
  timer: ReturnType<typeof setTimeout> | null;
  controller: AbortController | null;
  backoffMs: number;
}

const states = new Map<string, ResourceState<unknown>>();

function getState<T>(url: string): ResourceState<T> {
  let s = states.get(url) as ResourceState<T> | undefined;
  if (!s) {
    s = {
      data: null,
      error: null,
      subscribers: 0,
      listeners: new Set(),
      timer: null,
      controller: null,
      backoffMs: BASE_INTERVAL_MS,
    };
    states.set(url, s as ResourceState<unknown>);
  }
  return s;
}

function notifyListeners<T>(s: ResourceState<T>) {
  for (const listener of s.listeners) listener();
}

async function parseJson<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

async function fetchOnce<T>(url: string, s: ResourceState<T>): Promise<void> {
  s.controller = new AbortController();
  try {
    const res = await fetch(url, {
      credentials: "include",
      signal: s.controller.signal,
    });
    if (!res.ok) {
      throw new Error(`${url} responded ${res.status}`);
    }
    s.data = await parseJson<T>(res);
    s.error = null;
    s.backoffMs = BASE_INTERVAL_MS; // reset on success
  } catch (error) {
    // Abort errors are navigation/unmount noise, never a real failure.
    if (error instanceof DOMException && error.name === "AbortError") return;
    s.error = error instanceof Error ? error : new Error(String(error));
    s.backoffMs = Math.min(s.backoffMs * 2, MAX_BACKOFF_MS);
  } finally {
    s.controller = null;
  }
}

function scheduleNext<T>(url: string, s: ResourceState<T>) {
  if (s.subscribers <= 0) return;
  s.timer = setTimeout(async () => {
    s.timer = null;
    await fetchOnce(url, s);
    notifyListeners(s);
    scheduleNext(url, s);
  }, s.error ? s.backoffMs : BASE_INTERVAL_MS);
}

function subscribe<T>(url: string): () => void {
  const s = getState<T>(url);
  s.subscribers += 1;

  if (s.subscribers === 1) {
    // First subscriber starts the loop.
    void fetchOnce(url, s).then(() => {
      notifyListeners(s);
      scheduleNext(url, s);
    });
  }

  return () => {
    s.subscribers -= 1;
    if (s.subscribers === 0) {
      if (s.timer) {
        clearTimeout(s.timer);
        s.timer = null;
      }
      if (s.controller) {
        s.controller.abort();
        s.controller = null;
      }
    }
  };
}

/**
 * Subscribe to a shared polled resource. Mirrors the shared state into React
 * state so every consumer re-renders when new data (or an error) arrives.
 */
export function useSharedResource<T>(url: string): {
  data: T | null;
  error: Error | null;
} {
  // Initial mirror from the shared state; the effect keeps it in sync.
  const [data, setData] = useState<T | null>(() => getState<T>(url).data);
  const [error, setError] = useState<Error | null>(() =>
    getState<T>(url).error
  );

  useEffect(() => {
    // The shared state object is per-URL module state with stable identity,
    // so `url` is the only real dependency.
    const s = getState<T>(url);
    const sync = () => {
      setData(s.data);
      setError(s.error);
    };
    s.listeners.add(sync);
    sync(); // pull current shared state immediately
    const unsubscribe = subscribe<T>(url);
    return () => {
      s.listeners.delete(sync);
      unsubscribe();
    };
  }, [url]);

  return { data, error };
}

/** Manually trigger a refetch for a shared resource (e.g. after a mutation). */
export async function refreshSharedResource<T>(url: string): Promise<T | null> {
  const s = getState<T>(url);
  await fetchOnce(url, s);
  notifyListeners(s);
  return s.data;
}
