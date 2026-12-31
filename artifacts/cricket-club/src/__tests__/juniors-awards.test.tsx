/**
 * Public junior awards honour board (awards night plan, Phase 7e): it reads
 * only the junior awards endpoint and prints the names exactly as the server
 * sent them (club name style, "Private Player"), with no links to a child.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { screen, cleanup } from "@testing-library/react";
import JuniorsAwards from "@/pages/juniors-awards";
import { renderAt } from "@/test/render";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Junior awards honour board", () => {
  it("lists published junior winners as the server names them, without links", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        calls.push(url);
        const body = url.endsWith("/api/juniors/awards")
          ? [
              {
                id: 1,
                title: "Most Improved",
                description: "",
                ageGroup: "Year 6",
                category: null,
                displayOrder: 0,
                winners: [
                  { id: 10, season: 2025, name: "Sam W", displayOrder: 0 },
                  { id: 11, season: 2024, name: "Private Player", displayOrder: 0 },
                ],
              },
              {
                id: 2,
                title: "Empty",
                description: "",
                ageGroup: null,
                category: null,
                displayOrder: 1,
                winners: [],
              },
            ]
          : {};
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );
    renderAt(<JuniorsAwards />, "/juniors/awards");
    expect(await screen.findByText("Most Improved")).toBeInTheDocument();
    expect(screen.getByText("Sam W")).toBeInTheDocument();
    expect(screen.getByText("Private Player")).toBeInTheDocument();
    expect(screen.getByText("2025/26")).toBeInTheDocument();
    // An award with no published winners isn't shown.
    expect(screen.queryByText("Empty")).toBeNull();
    expect(screen.queryAllByRole("link", { name: /Sam W|Private Player/ })).toHaveLength(0);
    expect(calls.some((u) => /\/api\/awards(\b|$)/.test(u))).toBe(false);
  });
});
