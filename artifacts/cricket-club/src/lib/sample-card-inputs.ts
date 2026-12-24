import type { ShareCardInput } from "@/lib/share-card";

// Representative sample inputs per card kind, used to render gallery thumbnails
// and to drive the Social Studio layer editor's preview/field context. These are
// display-only stand-ins — they never touch real club data.
const SAMPLES: { [K in ShareCardInput["kind"]]: Extract<ShareCardInput, { kind: K }> } = {
  milestone: {
    kind: "milestone",
    playerName: "Sample Player",
    tierLabel: "Centurion",
    tierIndex: 2,
    milestoneLabel: "Career Runs",
    currentValue: 1000,
    threshold: 1000,
    headline: "1,000 CLUB RUNS",
  },
  player: {
    kind: "player",
    playerName: "Sample Player",
    gradesPlayed: "A Grade",
    stats: [
      { label: "Runs", value: 1234 },
      { label: "Wickets", value: 56 },
      { label: "Games", value: 89 },
    ],
    headline: "PLAYER SPOTLIGHT",
  },
  record: {
    kind: "record",
    title: "Highest Score",
    playerName: "Sample Player",
    value: "187*",
    grade: "A Grade",
    headline: "CLUB RECORD",
  },
  gradeLeader: {
    kind: "gradeLeader",
    grade: "A Grade",
    category: "Runs",
    playerName: "Sample Player",
    value: 642,
    headline: "LEADERBOARD",
  },
  premiership: {
    kind: "premiership",
    grade: "A Grade",
    year: 2024,
    competition: "One Day Premiership",
    result: "Champions",
    mom: "Sample Player",
    headline: "PREMIERS",
  },
  debut: {
    kind: "debut",
    playerName: "Sample Player",
    grade: "A Grade",
    capNumber: 123,
    season: "2024/25",
    opponent: "Rival Club",
    round: 5,
    headline: "DEBUT",
  },
  century: {
    kind: "century",
    playerName: "Sample Player",
    grade: "A Grade",
    runs: 112,
    balls: 98,
    notOut: true,
    opponent: "Rival Club",
    round: 5,
    headline: "CENTURY",
  },
  fiveFor: {
    kind: "fiveFor",
    playerName: "Sample Player",
    grade: "A Grade",
    wickets: 5,
    runsConceded: 24,
    overs: "9.2",
    figures: "5/24",
    opponent: "Rival Club",
    round: 5,
    headline: "FIVE-FOR",
  },
  matchSummary: {
    kind: "matchSummary",
    matchTitle: "A Grade • Round 5",
    matchType: "One Day",
    date: "Sat 12 Oct 2024",
    venue: "Sample Oval",
    result: "Sample Club won by 5 wickets",
    resultWinner: "club",
    club: {
      name: "Sample Club",
      shortName: "SC",
      primaryColor: "#333F48",
      secondaryColor: "#FBAC27",
      textColor: "#F5F2E8",
    },
    opposition: {
      name: "Rival Club",
      shortName: "RIV",
      primaryColor: "#1E3A5F",
      secondaryColor: "#FFFFFF",
      textColor: "#FFFFFF",
    },
    innings: [
      {
        teamKey: "opposition",
        inningsNum: 1,
        totalRuns: "185",
        wickets: "10",
        overs: "44.3",
        topBatters: [
          { name: "R. Batter", runs: 64, balls: 71 },
          { name: "S. Striker", runs: 41, balls: 38 },
        ],
        topBowlers: [{ name: "Sample Player", wickets: 3, runs: 28, overs: "9" }],
      },
      {
        teamKey: "club",
        inningsNum: 2,
        totalRuns: "186",
        wickets: "5",
        overs: "41.1",
        topBatters: [
          { name: "Sample Player", runs: 72, balls: 80, notOut: true },
          { name: "T. Opener", runs: 45, balls: 52 },
        ],
        topBowlers: [{ name: "O. Bowler", wickets: 2, runs: 33, overs: "8" }],
      },
    ],
    headline: "MATCH RESULT",
  },
  matchDay: {
    kind: "matchDay",
    roundLabel: "ROUND 8",
    oppositionName: "Baldivis",
    homeAway: "HOME",
    venue: "Sample Oval",
    date: "SAT 14 DEC",
    startTime: "12:00 PM",
    noteTitle: "SELECTION NOTE",
    noteBody: "Squad announced Thursday night — get down and support the club.",
  },
  teamList: {
    kind: "teamList",
    gradeRound: "A GRADE — ROUND 8",
    competitionLine: "First Grade • One Day",
    venueDateTime: "Sample Oval • Sat 14 Dec • 12:00 PM",
    roundLabel: "ROUND 8",
    opponent: "Sample Rivals",
    venue: "Sample Oval",
    date: "SAT 14 DEC",
    startTime: "12:00 PM",
    players: [
      // Initials as every real list prints them ("J. BURRAGE"), retest 5.
      { order: 1, firstInitial: "J", surname: "BURRAGE" },
      { order: 2, firstInitial: "T", surname: "RUDGE" },
      { order: 3, firstInitial: "M", surname: "MANUEL", role: "C" },
      { order: 4, firstInitial: "D", surname: "WHITFIELD" },
      { order: 5, firstInitial: "S", surname: "CURRIE", role: "WK" },
      { order: 6, firstInitial: "L", surname: "TALBOT", debut: true },
      { order: 7, firstInitial: "R", surname: "OSBORNE" },
      { order: 8, firstInitial: "B", surname: "GRIMSHAW" },
      { order: 9, firstInitial: "K", surname: "PARDOE" },
      { order: 10, firstInitial: "A", surname: "KEELEY" },
      { order: 11, firstInitial: "C", surname: "STANTON" },
    ],
  },
  weekendWrap: {
    kind: "weekendWrap",
    roundLabel: "ROUND 8 WRAP",
    dateRange: "13–14 DEC",
    matches: [
      {
        gradeLabel: "A GRADE",
        resultLine: "def. Baldivis by 32 runs",
        performers: "J. Manuel 74 • T. Burrage 3/21",
        outcome: "won",
      },
      {
        gradeLabel: "B GRADE",
        resultLine: "lost to Rockingham by 4 wickets",
        performers: "S. Rudge 51 • D. Currie 2/18",
        outcome: "lost",
      },
      {
        gradeLabel: "C GRADE",
        resultLine: "def. Pinjarra by 6 wickets",
        performers: "L. Whitfield 48* • M. Talbot 3/9",
        outcome: "won",
      },
      {
        gradeLabel: "U15",
        resultLine: "drew with Mandurah",
        performers: "H. Osborne 39 • C. Pardoe 2/12",
        outcome: "draw",
      },
    ],
  },
  ladder: {
    kind: "ladder",
    competitionName: "FIRST GRADE",
    gradeLabel: "A GRADE",
    asOfLabel: "AFTER ROUND 8",
    rows: [
      { pos: 1, team: "Your Club", played: 8, won: 7, lost: 1, points: 42, isClub: true },
      { pos: 2, team: "Baldivis", played: 8, won: 6, lost: 2, points: 38 },
      { pos: 3, team: "Rockingham", played: 8, won: 5, lost: 3, points: 33 },
      { pos: 4, team: "Mandurah", played: 8, won: 4, lost: 4, points: 28 },
      { pos: 5, team: "Pinjarra", played: 8, won: 3, lost: 5, points: 22 },
      { pos: 6, team: "Waroona", played: 8, won: 2, lost: 6, points: 16 },
      { pos: 7, team: "Dawesville", played: 8, won: 1, lost: 7, points: 10 },
    ],
  },
  bigMoment: {
    kind: "bigMoment",
    momentLabel: "CENTURY ALERT",
    playerName: "Jack Manuel",
    runs: 104,
    balls: 89,
    boundaryDetail: "11 fours • 3 sixes",
    oppositionName: "Baldivis",
    inningsLabel: "1ST INNINGS",
    liveScore: "4/218",
    oversChaseLine: "38.2 overs",
    equation: "Brings up his ton with a six over mid-wicket",
  },
  newSigning: {
    kind: "newSigning",
    playerFirstName: "Tom",
    playerLastName: "Burrage",
    role: "All-rounder",
    formerClub: "Rockingham",
    headline: "WELCOME TO THE CLUB",
    season: "2024/25",
  },
  countdown: {
    kind: "countdown",
    daysToGo: "2",
    eventLabel: "SEASON OPENER",
    hypeLine1: "THE WAIT IS ALMOST OVER",
    hypeLine2: "GET AROUND THE CLUB",
    dateVenue: "Sat 14 Dec • Sample Oval",
    fixtureLine: "A Grade vs Baldivis",
  },
  clubLeaderboard: {
    kind: "clubLeaderboard",
    title: "CLUB RUN SCORERS",
    subtitle: "Leading run scorer in each grade",
    season: "2024/25",
    category: "Runs",
    leaders: [
      { gradeLabel: "A GRADE", playerName: "Jack Manuel", value: "428" },
      { gradeLabel: "B GRADE", playerName: "Sam Rudge", value: "376" },
      { gradeLabel: "C GRADE", playerName: "Liam Whitfield", value: "342" },
      { gradeLabel: "U15", playerName: "Harry Osborne", value: "291" },
    ],
  },
  roundFixtures: {
    kind: "roundFixtures",
    roundLabel: "ROUND 15",
    date: "SATURDAY 14 FEB",
    fixtures: [
      { grade: "A", opponent: "Baldivis", venue: "Sample Oval", startTime: "1:00" },
      { grade: "B", opponent: "Rockingham", venue: "Rockingham Park", startTime: "1:00" },
      { grade: "C", opponent: "Pinjarra", venue: "Sample Oval 2", startTime: "12:30" },
      { grade: "F", opponent: "Mandurah", venue: "Mandurah Reserve", startTime: "9:00" },
    ],
  },
  tradingCard: {
    kind: "tradingCard",
    playerName: "Sample Player",
    role: "Batting all-rounder",
    capNumber: 242,
    season: "2025/26",
    stats: [
      { label: "Matches", value: "48" },
      { label: "Runs", value: "1,294" },
      { label: "Wickets", value: "61" },
      { label: "Average", value: "29.8" },
    ],
  },
  teamListRound: {
    kind: "teamListRound",
    roundLabel: "ROUND 15",
    date: "SATURDAY 14 FEB",
    teams: (
      [
        ["A Grade", "Baldivis"],
        ["B Grade", "Rockingham"],
        ["C Grade", "Pinjarra"],
      ] as const
    ).map(([grade, opp]) => ({
      grade,
      gradeRound: `${grade.toUpperCase()} · ROUND 15`,
      competitionLine: "ONE DAY",
      venueDateTime: `v ${opp} · Sat 14 Dec · 1:00 PM`,
      players: [
        "Burrage",
        "Rudge",
        "Manuel",
        "Whitfield",
        "Currie",
        "Talbot",
        "Osborne",
        "Grimshaw",
        "Pardoe",
        "Keeley",
        "Stanton",
        "Miles",
      ].map((surname, i) => ({
        order: i + 1,
        firstInitial: "JTMDSLRBKACP"[i],
        surname,
        ...(i === 0 ? { role: "C" as const } : i === 4 ? { role: "WK" as const } : {}),
      })),
    })),
  },
  juniorHighlights: {
    kind: "juniorHighlights",
    grade: "UNDER 13",
    roundLabel: "ROUND 9 · SATURDAY",
    highlights: [
      { name: "Riley Thompson", note: "Top score", figure: "52*" },
      { name: "Ava Morgan", note: "Best bowling", figure: "3/9" },
      { name: "Noah Kelly", note: "Run out from the deep", figure: "RO" },
    ],
  },
  awardSlide: {
    kind: "awardSlide",
    design: "award-reveal",
    eyebrow: "GRADE AWARDS · 2026/27",
    headline: "Sam Taylor",
    subline: "Club Champion",
    body: "Led from the front all season, with bat and ball.",
    photoUrl: null,
  },
  awardWinner: {
    kind: "awardWinner",
    awardTitle: "Club Champion",
    seasonLabel: "2026/27",
    playerName: "Sam Taylor",
    category: "Club awards",
    line: "612 runs @ 47.1 and 18 wickets",
    photoUrl: null,
  },
  announcement: {
    kind: "announcement",
    eyebrow: "CLUB NEWS",
    headline: "Senior registration now open",
    subline: "Register online before the first training session",
  },
  sponsor: {
    kind: "sponsor",
    seasonLabel: "2026/27",
    sponsorName: "Your Sponsor",
    tagline: "Supporting our community",
    sponsorLogoUrl: null,
  },
  resultsSummary: {
    kind: "resultsSummary",
    dateLabel: "SATURDAY 14 FEBRUARY",
    roundLabel: "ROUND 15",
    results: [
      {
        grade: "A GRADE",
        clubName: "SAMPLE CLUB",
        clubScore: "",
        oppName: "BALDIVIS",
        oppScore: "",
        outcome: "noResult",
        note: "WASHED OUT",
      },
      {
        grade: "B GRADE",
        clubName: "SAMPLE CLUB",
        clubScore: "3/115 (22.1)",
        oppName: "ROCKINGHAM",
        oppScore: "114 (40.5)",
        outcome: "won",
        bat1Name: "A. Burrage",
        bat1Figure: "32* (34)",
        bat2Name: "D. Rudge",
        bat2Figure: "26 (31)",
        bowl1Name: "U. Manuel",
        bowl1Figure: "3/28 (10)",
        bowl2Name: "K. Whitfield",
        bowl2Figure: "2/15 (4)",
      },
      {
        grade: "C GRADE",
        clubName: "SAMPLE CLUB",
        clubScore: "99 (37.4)",
        oppName: "PINJARRA",
        oppScore: "3/100 (26.5)",
        outcome: "lost",
        bat1Name: "D. Currie",
        bat1Figure: "33 (93)",
        bat2Name: "M. Talbot",
        bat2Figure: "27 (48)",
        bowl1Name: "P. Osborne",
        bowl1Figure: "1/7 (1)",
        bowl2Name: "M. Grimshaw",
        bowl2Figure: "1/10 (5)",
      },
    ],
  },
  teamOfWeek: {
    kind: "teamOfWeek",
    title: "SENIOR TEAM OF THE WEEK",
    dateLabel: "14 FEBRUARY",
    players: [
      ["L. Burrage", "110*", "C GRADE", "(C)"],
      ["L. Rudge", "66*", "E GRADE"],
      ["T. Manuel", "52", "F GRADE"],
      ["R. Whitfield", "46", "E GRADE"],
      ["D. Currie", "46", "E GRADE"],
      ["G. Talbot", "19 & 2 ST", "D GRADE", "(WK)"],
      ["V. Osborne", "4/21 & 16", "C GRADE"],
      ["R. Grimshaw", "5/28", "E GRADE"],
      ["A. Pardoe", "3/43 & 21", "D GRADE"],
      ["M. Keeley", "3/25", "D GRADE"],
      ["U. Stanton", "3/28", "B GRADE"],
      ["A. Miles", "3/30", "F GRADE"],
    ].map(([name, figure, grade, role]) => ({
      name: name ?? "",
      figure: figure ?? "",
      grade: grade ?? "",
      ...(role ? { role } : {}),
      photoUrl: null,
    })),
  },
};

/**
 * The generic club tokens sample data uses for the tenant's own side.
 * Opposition names ("Rival Club", "Baldivis", …) are deliberately NOT tokens —
 * they are the other side of the fixture, not the tenant.
 */
const CLUB_TOKEN_RE = /SAMPLE CLUB|YOUR CLUB|Sample Club|Your Club/g;

function replaceClubTokens<T>(value: T, club: string): T {
  if (typeof value === "string") {
    return value.replace(CLUB_TOKEN_RE, (token) =>
      token === token.toUpperCase() ? club.toUpperCase() : club,
    ) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((v) => replaceClubTokens(v, club)) as unknown as T;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = replaceClubTokens(v, club);
    return out as T;
  }
  return value;
}

/**
 * A representative input for `kind`, for previews and form seeding.
 *
 * Pass `clubName` (already shortened — see `shortClubName`) to have the sample
 * speak as the tenant: "Sample Club won by 5 wickets" → "Mandurah won by 5
 * wickets", the ladder's highlighted row becomes the tenant's, and so on. The
 * Studio gallery and the composer seed both do this, so a club browsing card
 * designs sees ITS results, not a generic club's. Omitted → the neutral sample,
 * unchanged (tests, brand-less contexts).
 *
 * Substitution deep-clones; the shared sample objects are never mutated.
 */
export function sampleCardInput(
  kind: ShareCardInput["kind"],
  clubName?: string | null,
): ShareCardInput {
  const sample = SAMPLES[kind];
  if (!clubName?.trim()) return sample;
  return replaceClubTokens(sample, clubName.trim());
}

/** Sample junior names: plainly stand-ins, never a real child (or a senior). */
const JUNIOR_SURNAMES = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K"].map(
  (l) => `JUNIOR ${l}`,
);

/**
 * Junior stand-ins for the kinds a junior card is made from (New Studio's Create):
 * junior grades and plainly sample junior names, and no photo anywhere. Junior
 * previews draw these, never the senior samples (whose names read as senior players).
 */
const JUNIOR_SAMPLES: Partial<{
  [K in ShareCardInput["kind"]]: Extract<ShareCardInput, { kind: K }>;
}> = {
  teamList: {
    kind: "teamList",
    gradeRound: "UNDER 13 — ROUND 4",
    competitionLine: "Under 13 • Junior",
    venueDateTime: "Sample Oval • Sat 14 Dec • 8:30 AM",
    roundLabel: "ROUND 4",
    opponent: "Sample Rivals",
    venue: "Sample Oval",
    date: "SAT 14 DEC",
    startTime: "8:30 AM",
    players: JUNIOR_SURNAMES.map((surname, i) => ({
      order: i + 1,
      surname,
      ...(i === 0 ? { role: "C" } : {}),
    })),
  },
  matchDay: {
    kind: "matchDay",
    roundLabel: "ROUND 4",
    oppositionName: "Sample Rivals",
    homeAway: "HOME",
    venue: "Sample Oval",
    date: "SAT 14 DEC",
    startTime: "8:30 AM",
    noteTitle: "UNDER 13",
    noteBody: "Come down and cheer on our juniors.",
  },
  matchSummary: {
    ...SAMPLES.matchSummary,
    matchTitle: "Under 13 • Round 4",
    matchType: "Junior",
    date: "Sat 14 Dec 2024",
    result: "Sample Club won by 4 wickets",
    innings: [
      {
        teamKey: "opposition",
        inningsNum: 1,
        totalRuns: "98",
        wickets: "8",
        overs: "25",
        topBatters: [
          { name: "Junior K", runs: 21, balls: 30 },
          { name: "Junior J", runs: 14, balls: 22 },
        ],
        topBowlers: [{ name: "Junior A", wickets: 2, runs: 11, overs: "4" }],
      },
      {
        teamKey: "club",
        inningsNum: 2,
        totalRuns: "99",
        wickets: "6",
        overs: "22.4",
        topBatters: [
          { name: "Junior B", runs: 26, balls: 31, notOut: true },
          { name: "Junior C", runs: 18, balls: 25 },
        ],
        topBowlers: [{ name: "Junior H", wickets: 2, runs: 9, overs: "4" }],
      },
    ],
  },
  milestone: {
    kind: "milestone",
    playerName: "Junior A",
    tierLabel: "Milestone",
    tierIndex: 1,
    milestoneLabel: "Junior Runs",
    currentValue: 100,
    threshold: 100,
    headline: "100 JUNIOR RUNS",
  },
};

/**
 * A junior card's sample: the junior stand-in for `kind` (see `JUNIOR_SAMPLES`),
 * speaking as the club when a name is given. A kind without one gets the general
 * sample. Every photo is cleared either way.
 */
export function juniorSampleCardInput(
  kind: ShareCardInput["kind"],
  clubName?: string | null,
): ShareCardInput {
  const sample = (JUNIOR_SAMPLES[kind] ?? SAMPLES[kind]) as ShareCardInput;
  const named = clubName?.trim() ? replaceClubTokens(sample, clubName.trim()) : sample;
  return withoutPhotos(named);
}

/** A deep copy with every photo URL cleared (a junior preview shows none). */
function withoutPhotos<T>(value: T): T {
  if (Array.isArray(value)) return value.map(withoutPhotos) as unknown as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = /photo(url)?$/i.test(k) && typeof v === "string" ? null : withoutPhotos(v);
    }
    return out as T;
  }
  return value;
}

/** The career fields a games milestone card carries (#720, #724). */
const CAREER_SAMPLE = {
  careerRuns: 4812,
  careerWickets: 163,
  careerCatches: 71,
  careerStumpings: 0,
  careerHighScore: "112*",
  careerBestBowling: "6/31",
  careerPremierships: 3,
  careerPremiershipList: "A Grade 2019/20 · A Grade 2018/19 · B Grade 2015/16",
} as const;

const CAREER_KEYS = [
  "careerRuns",
  "careerWickets",
  "careerCatches",
  "careerStumpings",
  "careerHighScore",
  "careerBestBowling",
] as const;

/** A senior games milestone with a full career: what the games layout (stats row, premierships) is for. */
const GAMES_MILESTONE_SAMPLE: Extract<ShareCardInput, { kind: "milestone" }> = {
  kind: "milestone",
  playerName: "Sample Player",
  tierLabel: "200 Games",
  tierIndex: 2,
  milestoneLabel: "Career Games",
  currentValue: 200,
  threshold: 200,
  headline: "200 CAREER GAMES",
  ...CAREER_SAMPLE,
};

/**
 * The card a template update preview draws (Dec 2026): for a milestone, a
 * senior games milestone with career values, so the layout's games parts (the
 * stats row and premierships line, shown only with career values) draw in
 * both "Yours now" and "After update". The club's own games milestone card
 * keeps its values, gaining sample ones only when it has none; any other
 * milestone card (or the plain sample) becomes the games sample, with the
 * card's player and photo. Other kinds, and junior cards, are left as they are.
 */
export function updatePreviewInput(input: ShareCardInput): ShareCardInput {
  if (input.kind !== "milestone" || (input as { junior?: unknown }).junior === true) return input;
  const card = input as Extract<ShareCardInput, { kind: "milestone" }> & Record<string, unknown>;
  const games = /\bgames?\b/i.test(String(card.milestoneLabel ?? ""));
  if (games) {
    return CAREER_KEYS.some((k) => card[k] !== undefined && card[k] !== null && card[k] !== "")
      ? input
      : ({ ...card, ...CAREER_SAMPLE } as ShareCardInput);
  }
  return {
    ...GAMES_MILESTONE_SAMPLE,
    playerName: card.playerName || GAMES_MILESTONE_SAMPLE.playerName,
    ...(card.photoUrl ? { photoUrl: card.photoUrl } : {}),
  } as ShareCardInput;
}
