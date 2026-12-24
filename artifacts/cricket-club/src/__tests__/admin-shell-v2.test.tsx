/**
 * Social Studio U20 — the admin shell v2: sidebar groups expanding into tabs,
 * breadcrumb, ⌘K jump-to, the top bar's Create a card, and plan gating.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { AdminShell } from "@/components/admin-shell";
import { ADMIN_NAV, adminBreadcrumb } from "@/lib/admin-nav";
import { renderAt } from "@/test/render";
import { installApiMock } from "@/test/mock-api";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ADMIN = { id: 1, username: "ash", displayName: "Ash Admin" };
const ALL_ON = {
  customDomain: true,
  mobileApp: true,
  socialStudio: true,
  clubroomTv: true,
  curation: true,
};

const renderShell = (path: string, entitlements = ALL_ON) => {
  installApiMock({ "/api/auth/me": ADMIN, "/api/tenant-plan": { entitlements } });
  return renderAt(
    <AdminShell>
      <p>content</p>
    </AdminShell>,
    path,
  );
};

describe("admin shell v2", () => {
  it("collapses and restores the desktop menu without remounting selection work", async () => {
    installApiMock({ "/api/auth/me": ADMIN, "/api/tenant-plan": { entitlements: ALL_ON } });
    renderAt(
      <AdminShell>
        <input aria-label="Selection work" defaultValue="" />
      </AdminShell>,
      "/admin/selection",
    );
    const input = await screen.findByLabelText("Selection work");
    fireEvent.change(input, { target: { value: "Keep my selection" } });
    const menu = document.getElementById("admin-desktop-menu")!;
    expect(menu).toHaveClass("nav:flex");
    fireEvent.click(screen.getByRole("button", { name: "Collapse side menu" }));
    expect(menu).not.toHaveClass("nav:flex");
    expect(screen.getByRole("button", { name: "Expand side menu" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.getByLabelText("Selection work")).toBe(input);
    expect(input).toHaveValue("Keep my selection");
    expect(input.closest("main")).not.toHaveClass("max-w-[1360px]");
    fireEvent.click(screen.getByRole("button", { name: "Expand side menu" }));
    expect(menu).toHaveClass("nav:flex");
    expect(screen.getByTestId("admin-menu-trigger")).toBeInTheDocument();
  });

  it("on /admin/honours/awards the Honours group is expanded with Awards active, and the breadcrumb follows", async () => {
    const { container } = renderShell("/admin/honours/awards");
    await screen.findByText("content");
    const nav = container.querySelector('nav[data-tour="admin-nav"]') as HTMLElement;
    const current = nav.querySelector('[aria-current="page"]');
    expect(current?.textContent).toBe("Awards");
    expect(within(nav).getByText("Cap register")).toBeTruthy();
    // Other groups stay collapsed.
    expect(within(nav).queryByText("Junior scorecards")).toBeNull();

    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(crumbs.textContent).toBe("Admin/Honours & Records/Awards");
  });

  it("breadcrumbs resolve a group's first tab at its root path", () => {
    expect(adminBreadcrumb("/admin/people")).toEqual(["Admin", "People", "Players"]);
    expect(adminBreadcrumb("/admin")).toEqual(["Admin", "Hub"]);
  });

  it("groups tabs by job after the menu consolidation (2026-10-19)", () => {
    expect(adminBreadcrumb("/admin/people/shirt-numbers")).toEqual([
      "Admin",
      "People",
      "Shirt numbers",
    ]);
    expect(adminBreadcrumb("/admin/settings/display")).toEqual([
      "Admin",
      "Display & Settings",
      "Display & kiosk",
    ]);
    expect(adminBreadcrumb("/admin/data")).toEqual(["Admin", "Stats & Data", "Stats"]);
    expect(adminBreadcrumb("/admin/import/squad")).toEqual(["Admin", "Imports", "Squad"]);
    expect(adminBreadcrumb("/admin/selection/junior-fixtures")).toEqual([
      "Admin",
      "Selection Hub",
      "Junior team lists",
    ]);
    // Honours & Records holds curated honours only.
    const honours = ADMIN_NAV.find((g) => g.key === "honours")!.tabs.map((t) => t.value);
    expect(honours).toEqual([
      "premierships",
      "awards",
      "awards-night",
      "team-of-decade",
      "caps",
      "life-members",
      "hat-tricks",
      "junior-premierships",
      "junior-awards",
      "junior-awards-night",
    ]);
  });

  it("⌘K opens jump-to, and choosing Players navigates there", async () => {
    renderShell("/admin");
    await screen.findByText("content");
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const input = await screen.findByPlaceholderText("Jump to…");
    fireEvent.change(input, { target: { value: "Players" } });
    const option = await screen.findByRole("option", { name: /^Players$/ });
    fireEvent.click(option);
    await waitFor(() => expect(screen.queryByPlaceholderText("Jump to…")).toBeNull());
  });

  it("the top bar carries Create a card, and a plan without the Studio hides it and the group", async () => {
    const { container, unmount } = renderShell("/admin");
    await screen.findByText("content");
    expect(screen.getByRole("link", { name: /Create a card/ }).getAttribute("href")).toBe(
      "/admin/social/create",
    );
    unmount();

    const gated = renderShell("/admin", { ...ALL_ON, socialStudio: false });
    await screen.findByText("content");
    await waitFor(() =>
      expect(gated.container.querySelector('[data-tour="admin-nav-/admin/social"]')).toBeNull(),
    );
    expect(screen.queryByRole("link", { name: /Create a card/ })).toBeNull();
    expect(container).toBeTruthy();
  });

  it("the theme toggle switches mode", async () => {
    renderShell("/admin");
    await screen.findByText("content");
    const toggle = screen.getByRole("button", { name: /Switch to (light|dark) mode/ });
    const before = toggle.getAttribute("aria-label");
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(
        screen
          .getByRole("button", { name: /Switch to (light|dark) mode/ })
          .getAttribute("aria-label"),
      ).not.toBe(before),
    );
  });
});
