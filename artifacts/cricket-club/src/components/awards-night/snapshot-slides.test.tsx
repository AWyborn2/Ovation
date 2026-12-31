import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { AwardsNightSlide, VoteCount } from "@workspace/api-client-react";
import {
  achievementData,
  achievementSlide,
  voteCountSlides,
  voteRoundData,
  type AchievementData,
} from "./slide-data";
import { AchievementSlide, VoteRoundSlide } from "./snapshot-slides";
import { showSteps, stageKey } from "./show-steps";

const count: VoteCount = {
  id: 1,
  awardId: 2,
  awardTitle: "Club Medal",
  season: 2025,
  grade: "A Grade",
  rounds: ["R1", "R2", "GF"],
  rows: [
    { name: "A One", votes: [3, 0, 3] },
    { name: "B Two", votes: [2, 3, 0] },
    { name: "C Three", votes: [1, 3, null] },
  ],
  roundLinks: [],
  updatedAt: "2026-01-01T00:00:00Z",
};

describe("voteCountSlides", () => {
  const slides = voteCountSlides(count, new Set(["s_taken"]));

  it("makes a heading and one slide per round, each with its own id and a text version", () => {
    expect(slides.map((s) => s.type)).toEqual(["section", "voteRound", "voteRound", "voteRound"]);
    expect(new Set(slides.map((s) => s.id)).size).toBe(4);
    expect(slides[0].heading).toBe("Club Medal · A Grade");
    expect(slides[2].heading).toBe("A Grade · Round 2");
    expect(slides[2].body).toContain("3 votes: B Two");
    expect(slides[2].notes).toBe("3 votes: B Two\n3 votes: C Three");
    expect(slides[3].heading).toBe("A Grade · Grand Final");
  });

  it("round trips through stored data, and refuses data that does not fit", () => {
    const stored = JSON.parse(JSON.stringify(slides[2])) as AwardsNightSlide;
    expect(voteRoundData(stored)).toMatchObject({ label: "Round 2", final: false });
    expect(voteRoundData({ type: "voteRound", data: { kind: "voteRound" } })).toBeNull();
    expect(voteRoundData({ type: "text", data: stored.data })).toBeNull();
  });

  it("is two steps in the show, and stays one thing on screen across them", () => {
    const steps = showSteps(slides);
    expect(steps.map((s) => [s.slide, s.revealed])).toEqual([
      [0, true],
      [1, false],
      [1, true],
      [2, false],
      [2, true],
      [3, false],
      [3, true],
    ]);
    expect(stageKey(slides[1], steps[1])).toBe(stageKey(slides[1], steps[2]));
    expect(stageKey(slides[0], steps[0])).toBe(`${slides[0].id}:1`);
  });
});

describe("voteCountSlides with linked rounds", () => {
  const link = (round: string, label: string, status: string, note: string | null) => ({
    round,
    label,
    matchId: note ? 1 : null,
    status,
    note,
    chosen: false,
  });
  const withBye: VoteCount = {
    ...count,
    rounds: ["R1", "R2", "R3", "T20 R1"],
    rows: [
      { name: "A One", votes: [3, 0, 0, 3] },
      { name: "B Two", votes: [2, 0, null, 2] },
    ],
    roundLinks: [
      link("R1", "Round 1", "played", "v Mandurah · 13/12/2025"),
      link("R2", "Round 2", "abandoned", "v Pinjarra · 20/12/2025 · abandoned"),
      link("R3", "Round 3", "bye", "Bye, no match"),
      link("T20 R1", "T20 Round 1", "played", "v Waroona · 10/01/2026"),
    ] as VoteCount["roundLinks"],
  };
  const slides = voteCountSlides(withBye, new Set());

  it("gives a round with no votes no slide, and tells the presenter why", () => {
    expect(slides.map((s) => s.heading)).toEqual([
      "Club Medal · A Grade",
      "A Grade · Round 1",
      "A Grade · T20 Round 1",
    ]);
    expect(slides[0].notes).toBe(
      "Round 2: no votes (v Pinjarra · 20/12/2025 · abandoned)\nRound 3: no votes (Bye, no match)",
    );
    expect(voteRoundData(slides[2])).toMatchObject({
      final: true,
      match: "v Waroona · 10/01/2026",
    });
  });

  it("shows the match on the slide", () => {
    render(<VoteRoundSlide data={voteRoundData(slides[1])!} revealed={false} />);
    expect(screen.getByTestId("vote-round-match")).toHaveTextContent("v Mandurah · 13/12/2025");
  });
});

describe("VoteRoundSlide", () => {
  const data = voteRoundData(voteCountSlides(count, new Set())[2])!;
  const shown = () =>
    within(screen.getByTestId("vote-ladder"))
      .getAllByText(/One|Two|Three/)
      .map((el) => el.closest("[data-shown]") as HTMLElement)
      .filter((row) => row.dataset.shown === "true")
      .map((row) => row.textContent);

  it("reads out the round's votes beside the ladder as it stood", () => {
    render(<VoteRoundSlide data={data} revealed={false} />);
    expect(screen.getByText("Round 2")).toBeInTheDocument();
    expect(screen.getByText("Votes this round")).toBeInTheDocument();
    // Before round 2: A One 3, B Two 2, C Three 1.
    expect(shown()).toEqual(["2B Two2", "3C Three1", "1A One3"]);
  });

  it("moves the ladder to the new order with what each player gained", () => {
    render(<VoteRoundSlide data={data} revealed />);
    // After round 2: B Two 5, C Three 4, A One 3.
    expect(shown()).toEqual(["1B Two+35", "2C Three+34", "3A One3"]);
  });
});

describe("AchievementSlide", () => {
  const a: AchievementData = {
    kind: "century",
    playerName: "Sam Example",
    photoUrl: null,
    grade: "A Grade",
    matchLabel: "Round 5 v Mandurah",
    headline: "104* off 87 balls",
    detail: "12 fours",
    overs: ["2..4.1", "6W"],
  };

  it("draws the innings ball by ball, and no photo frame without a photo", () => {
    const { container } = render(<AchievementSlide data={a} />);
    expect(screen.getByText("Sam Example")).toBeInTheDocument();
    expect(screen.getByText("104* off 87 balls")).toBeInTheDocument();
    expect(screen.getByTestId("ball-by-ball").querySelectorAll(".an-ball")).toHaveLength(8);
    expect(container.querySelectorAll(".an-ball-boundary")).toHaveLength(2);
    expect(container.querySelectorAll(".an-ball-wicket")).toHaveLength(1);
    expect(container.querySelector("img")).toBeNull();
  });

  it("shows figures only when the match was not scored ball by ball, and the photo when there is one", () => {
    const { container } = render(
      <AchievementSlide data={{ ...a, overs: null, photoUrl: "/objects/p.jpg" }} />,
    );
    expect(screen.queryByTestId("ball-by-ball")).toBeNull();
    expect(container.querySelector("img")).toHaveAttribute("src", "/objects/p.jpg");
  });

  it("becomes a slide that reads back", () => {
    const slide = achievementSlide(a, new Set());
    expect(slide).toMatchObject({ type: "achievement", heading: "Century: Sam Example" });
    expect(achievementData(JSON.parse(JSON.stringify(slide)))).toEqual(a);
    expect(achievementData({ type: "achievement", data: { kind: "other" } })).toBeNull();
  });
});
