import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const mockUseSharedResource = vi.fn();
const mockRefresh = vi.fn();

vi.mock("@/hooks/useSharedResource", () => ({
  useSharedResource: (...args: unknown[]) => mockUseSharedResource(...args),
  refreshSharedResource: (...args: unknown[]) => mockRefresh(...args),
}));

vi.mock("@/lib/auth-fetch", () => ({
  authFetch: vi.fn().mockResolvedValue({ ok: true }),
}));

vi.mock("@/components/NotificationItem", () => ({
  NotificationItem: () => <div data-testid="notification-item" />,
}));

import { NotificationDropdown } from "./NotificationDropdown";

function openDropdown() {
  render(<NotificationDropdown />);
  fireEvent.click(screen.getByRole("button"));
}

describe("NotificationDropdown error state", () => {
  beforeEach(() => {
    mockRefresh.mockReset();
    mockRefresh.mockResolvedValue(null);
  });

  it("shows inline error with icon and retry button instead of endless loading", () => {
    mockUseSharedResource.mockReturnValue({
      data: null,
      error: new Error("/api/notifications responded 500"),
    });
    openDropdown();
    expect(screen.getByTestId("notifications-error")).toBeTruthy();
    expect(screen.getByText(/failed to load notifications/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: /retry/i })).toBeTruthy();
    expect(screen.queryByText("Loading...")).toBeNull();
  });

  it("retry button triggers refresh of the shared resource", () => {
    mockUseSharedResource.mockReturnValue({
      data: null,
      error: new Error("/api/notifications responded 500"),
    });
    openDropdown();
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(mockRefresh).toHaveBeenCalledWith("/api/notifications");
  });

  it("does not show error UI when data is present", () => {
    mockUseSharedResource.mockReturnValue({
      data: { notifications: [], unreadCount: 0 },
      error: null,
    });
    openDropdown();
    expect(screen.queryByTestId("notifications-error")).toBeNull();
    expect(screen.getByText(/no notifications yet/i)).toBeTruthy();
  });
});
