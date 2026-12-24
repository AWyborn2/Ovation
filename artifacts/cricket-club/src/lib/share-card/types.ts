// Card input shapes and shared option types for the share-card renderer.
// Bottom of the share-card dependency graph: this module imports nothing from
// its siblings so every other module can depend on it without cycles.
import type { CardTemplate, CardLayoutLayer } from "@workspace/api-client-react";
import type { HallsHeadBrand } from "@workspace/scorecard";
import type { DayFixtureRow, DayResultRow, TeamListOrder } from "@workspace/scorecard/card-content";

export const SIZES = {
  square: { w: 1080, h: 1080, label: "Feed square", code: "1080x1080" },
  portrait: { w: 1080, h: 1350, label: "Feed portrait", code: "1080x1350" },
  story: { w: 1080, h: 1920, label: "Story / TikTok", code: "1080x1920" },
  // Link previews, X and Facebook shares (Social Studio KTD11).
  landscape: { w: 1200, h: 630, label: "Landscape (links, X)", code: "1200x630" },
} as const;

export type CardSize = keyof typeof SIZES;

export type CardSponsor = {
  name: string;
  logoUrl: string;
};

export type StatLine = {
  label: string; // e.g. "Runs"
  value: string | number; // e.g. 1234 or "3/22"
};

// --- Match Summary card shapes ---------------------------------------------
// A self-contained, two-innings scorecard tile. Team colours/logos are carried
// on the card itself (they come from the opposition club brand + the HHCC
// palette) rather than the theme, so the innings blocks render in true team
// colours. Built either from a stored match (via buildScorecard) or by hand.
export type MatchSummaryTeam = {
  name: string;
  shortName?: string | null;
  primaryColor: string;
  secondaryColor: string;
  textColor: string;
  logoUrl?: string | null;
};

export type MatchSummaryBatter = {
  name: string;
  runs: number;
  balls?: number | null;
  notOut?: boolean;
};

export type MatchSummaryBowler = {
  name: string;
  wickets: number;
  runs: number;
  overs: string;
};

export type MatchSummaryInnings = {
  teamKey: "club" | "opposition";
  inningsNum: 1 | 2;
  totalRuns: string;
  wickets: string;
  overs: string;
  declared?: boolean;
  topBatters: MatchSummaryBatter[];
  topBowlers: MatchSummaryBowler[];
  /** Every batter, in batting order (the performance lists); absent on older inputs. */
  batters?: MatchSummaryBatter[];
  /** Everyone who bowled, in bowling order; absent on older inputs. */
  bowlers?: MatchSummaryBowler[];
};

// --- Pack A card shapes ------------------------------------------------------
// Row shapes for the repeat-driven Pack A kinds (team lists, weekend wrap
// blocks, ladder rows, club leaderboard rows). These bind into the pack
// templates' repeat groups rather than as single text fields.
export type TeamListPlayer = {
  order: number;
  surname: string;
  /** Optional real first-name initial for Broadcast team lists; absent in older snapshots. */
  firstInitial?: string;
  role?: "C" | "VC" | "WK" | "C/WK" | "VC/WK";
  /** First senior game for the club: a DEBUT badge on designs that show one. */
  debut?: boolean;
  /**
   * The player's season shirt number (season shirt numbers U7, KTD10). Only
   * printed when the card carries `numbering: "shirt"`; absent when unnumbered.
   */
  shirtNumber?: string | null;
  /**
   * An overseas player (ADR-009), from the published list's snapshot: a neutral
   * "OS" after the name, never a country. Absent on a withheld player.
   */
  overseas?: boolean;
};

/**
 * What a team-list row's number shows: the batting order (default) or, for a
 * club with season shirt numbers on, each player's shirt number.
 */
export type TeamListNumbering = "order" | "shirt";

/**
 * Fields a card carries when it is one slide of a balanced card set
 * (`lib/card-sets`). All optional: a card outside a set has none of them.
 */
export type SetSlideFields = {
  /** This slide is the set's cover. */
  setRole?: "cover";
  /** Page marker on a detail slide, e.g. "2/3". */
  setPage?: string | null;
  /** Row size shared by every detail slide in the set. */
  density?: SetDensity;
};

/** Row sizes a detail slide may use (one per set, so every slide matches). */
export type SetDensity = "spotlight" | "standard" | "compact";

export type WeekendWrapMatch = {
  gradeLabel: string;
  resultLine: string;
  performers: string;
  outcome: "won" | "lost" | "draw";
};

export type LadderRow = {
  pos: number;
  team: string;
  played: number;
  won: number;
  lost: number;
  points: number | string;
  isClub?: boolean;
};

export type ClubLeaderboardLeader = {
  gradeLabel: string;
  playerName: string;
  value: string;
};

export type ShareCardInput =
  | {
      kind: "milestone";
      playerName: string;
      tierLabel: string;
      tierIndex: number;
      milestoneLabel: string;
      currentValue: number;
      threshold?: number | null;
      headline?: string;
      photoUrl?: string | null;
      /**
       * The match this happened in, as its result card holds it (central
       * drafts): every match label (both scores, the result, venue, logos,
       * the innings lists) then works on this card too.
       */
      match?: CardMatch | null;
      /**
       * The player's season shirt number (season shirt numbers, U8), stamped
       * server-side on auto drafts; absent = no number, and the card shows no
       * badge (never a placeholder or the cap number).
       */
      shirtNumber?: string | null;
      /**
       * The player's club career up to and including the milestone match, for
       * the career stats line on a GAMES milestone (`milestoneCareerLines` in
       * @workspace/scorecard). Filled by Create's milestone prefill and the
       * automatic achievement drafts; editable; absent = no line. Never set on
       * a junior card.
       */
      careerRuns?: number | null;
      careerWickets?: number | null;
      careerCatches?: number | null;
      /** With any stumpings the line counts dismissals (catches + stumpings). */
      careerStumpings?: number | null;
      /** e.g. "142*" (asterisk = not out). */
      careerHighScore?: string | null;
      /** e.g. "6/23". */
      careerBestBowling?: string | null;
      /**
       * The player's premierships, the count their player profile shows
       * (premiership team lists linked by central GUID or by the club's player
       * id, each premiership once), for the premierships line on a GAMES
       * milestone. 0 or absent hides the line. Never set on a junior card.
       */
      careerPremierships?: number | null;
      /** Optional: "A Grade 2019/20 · B Grade 2015/16", newest first. */
      careerPremiershipList?: string | null;
      /**
       * Marks this as a JUNIOR card: it is forced to render in the junior brown
       * palette (regardless of the selected theme) and gets junior-specific
       * labels/filenames. Junior data stays isolated from senior records.
       */
      junior?: boolean;
    }
  | {
      kind: "player";
      playerName: string;
      gradesPlayed?: string | null;
      stats: StatLine[];
      headline?: string;
      photoUrl?: string | null;
      /**
       * The player's season shirt number (season shirt numbers, U8), stamped
       * server-side on auto drafts; absent = no number, and the card shows no
       * badge (never a placeholder or the cap number).
       */
      shirtNumber?: string | null;
    }
  | {
      kind: "record";
      title: string;
      playerName: string;
      value: string | number;
      grade?: string | null;
      headline?: string;
      photoUrl?: string | null;
    }
  | {
      kind: "gradeLeader";
      grade: string;
      category: string; // "Runs" | "Wickets" | ...
      playerName: string;
      value: string | number;
      headline?: string;
      photoUrl?: string | null;
    }
  | {
      kind: "premiership";
      grade: string;
      year: number; // start year, e.g. 2024 for the 2024/25 season
      competition: string;
      result?: string | null;
      mom?: string | null;
      headline?: string;
      /** Uploaded/selected premiership team photo → the `teamPhoto` slot. */
      teamPhotoUrl?: string | null;
    }
  | {
      kind: "debut";
      playerName: string;
      grade: string;
      capNumber?: number | null;
      season?: string | null;
      opponent?: string | null;
      round?: number | null;
      headline?: string;
      photoUrl?: string | null;
      /**
       * The match this happened in, as its result card holds it (central
       * drafts): every match label (both scores, the result, venue, logos,
       * the innings lists) then works on this card too.
       */
      match?: CardMatch | null;
    }
  // `newCap` ("New Cap") used to sit here. Retired in favour of `debut` above —
  // the same moment (a player's first-grade debut IS when they receive their
  // cap) with a superset of its fields (round, opponent, tributeLine).
  | {
      kind: "century";
      playerName: string;
      grade: string;
      runs: number;
      balls?: number | null;
      notOut?: boolean;
      opponent?: string | null;
      round?: number | null;
      headline?: string;
      photoUrl?: string | null;
      /**
       * The match this happened in, as its result card holds it (central
       * drafts): every match label (both scores, the result, venue, logos,
       * the innings lists) then works on this card too.
       */
      match?: CardMatch | null;
      /**
       * The player's season shirt number (season shirt numbers, U8), stamped
       * server-side on auto drafts; absent = no number, and the card shows no
       * badge (never a placeholder or the cap number).
       */
      shirtNumber?: string | null;
    }
  | {
      kind: "fiveFor";
      playerName: string;
      grade: string;
      wickets: number;
      runsConceded?: number | null;
      overs?: string | null;
      figures?: string | null;
      opponent?: string | null;
      round?: number | null;
      headline?: string;
      photoUrl?: string | null;
      /**
       * The match this happened in, as its result card holds it (central
       * drafts): every match label (both scores, the result, venue, logos,
       * the innings lists) then works on this card too.
       */
      match?: CardMatch | null;
      /**
       * The player's season shirt number (season shirt numbers, U8), stamped
       * server-side on auto drafts; absent = no number, and the card shows no
       * badge (never a placeholder or the cap number).
       */
      shirtNumber?: string | null;
    }
  | {
      kind: "matchSummary";
      matchTitle: string; // e.g. "A Grade • Round 5"
      /** Source round/stage metadata; absent in legacy saved cards. */
      roundLabel?: string;
      matchType?: string | null; // e.g. "One Day"
      date?: string | null;
      venue?: string | null;
      result: string;
      resultWinner: "club" | "opposition" | "draw";
      club: MatchSummaryTeam;
      opposition: MatchSummaryTeam;
      innings: MatchSummaryInnings[];
      headline?: string;
      /**
       * On-demand carousel: render the detailed Club Kit card (every innings,
       * top batters and bowlers) instead of the concise result card.
       */
      carouselDetail?: boolean;
      /**
       * On-demand carousel, junior day slide (ADR-010 P3): the junior results of
       * one day as compact rows (the multi-result layout). The match fields above
       * are the first result's; the layout prints only these rows.
       */
      carouselDay?: { heading: string; results: DayResultRow[] };
      /**
       * A slide's share of a performance list that continues on extra slides:
       * per list, the indexes of its rows this slide draws (`planTemplateSlides`).
       */
      performanceRows?: Partial<Record<string, number[]>>;
      /**
       * Marks this as a JUNIOR card: forces the junior brown palette and a
       * "JUNIOR MATCH" eyebrow so junior content reads distinctly from senior.
       */
      junior?: boolean;
    }
  | {
      kind: "matchDay";
      /** Grade/team label for fixture-based cards. */
      grade?: string;
      /** On-demand weekend set bookends, rendered by Club Kit only. */
      carouselPage?: {
        page: "title" | "sponsors";
        title: string;
        fixtureCount: number;
        sponsors: { name: string; logoUrl: string }[];
        /** Title: the cover photo. Sponsors page: its background photo (P6). */
        hasCoverPhoto?: boolean;
        /** Sponsors page (P6): the first N sponsors are major and print larger. */
        majorCount?: number;
        /** Sponsors page (P6): the thank-you heading and the call to action. */
        thankYou?: string;
        cta?: string;
        /** Sponsors page (P6): the club's next home game. */
        nextHome?: { match: string; when: string };
        /** Sponsors page (P6): "@ourclub · Our Cricket Club · ourclub.com.au". */
        socials?: string;
        /** The title page's livestream link, shortened ("youtube.com/@club"); P5. */
        livestream?: string;
      };
      /**
       * On-demand carousel, junior day slide (ADR-010 P3): the junior fixtures of
       * one day as compact rows under its heading (the multi-fixture layout).
       */
      carouselDay?: { heading: string; fixtures: DayFixtureRow[] };
      roundLabel: string;
      oppositionName: string;
      oppositionLogoUrl?: string | null;
      /** Which side the club is on for this fixture. */
      homeAway: "HOME" | "AWAY";
      venue: string;
      date: string;
      startTime: string;
      noteTitle?: string | null;
      noteBody?: string | null;
      /** JUNIOR card: forces the junior brown palette + junior labels. */
      junior?: boolean;
      /** Built from card content (ADR-010): names and crest are final, bind them as given. */
      namesResolved?: boolean;
      /** Optional data (ADR-010 P5), present only when the field is on and loaded. */
      ladderClub?: string;
      ladderOpposition?: string;
      lastMeeting?: string;
      milestoneWatch?: string;
    }
  | ({
      kind: "teamList";
      gradeRound: string;
      competitionLine: string;
      venueDateTime: string;
      players: TeamListPlayer[];
      /** "shirt": rows print season shirt numbers, never the batting order (KTD10). */
      numbering?: TeamListNumbering;
      /**
       * The player order the card was built in (build decision 16): the club's
       * default when it was made. Absent: As selected.
       */
      playerOrder?: TeamListOrder;
      /** This design's own player order, chosen in the editor; wins over `playerOrder`. */
      playerOrderOverride?: TeamListOrder;
      squadPhotoUrl?: string | null;
      /** JUNIOR card: forces the junior brown palette + junior labels. */
      junior?: boolean;
      /** The grade the XI is for (picks the team's own sponsor). */
      grade?: string;
      /** The big heading when it isn't the grade: a junior side's "YEAR 9 GOLD". */
      gradeHeading?: string;
      /** A named design for the card ("starting-xi"); absent = the pack's usual one. */
      design?: TeamListDesign;
    } & TeamListMatchParts &
      SetSlideFields)
  | ({
      kind: "weekendWrap";
      roundLabel: string;
      dateRange: string;
      matches: WeekendWrapMatch[];
      /**
       * Round-results carousel: each match's own result card (`matchSummary`), in the same
       * order as `matches`. Present, the wrap posts as its cover then one result card per
       * match; absent, as the list-style wrap.
       */
      results?: ShareCardInput[];
      /** JUNIOR card: forces the junior brown palette + junior labels. */
      junior?: boolean;
    } & SetSlideFields)
  | {
      kind: "ladder";
      competitionName: string;
      gradeLabel: string;
      asOfLabel: string;
      rows: LadderRow[];
      /** JUNIOR card: forces the junior brown palette + junior labels. */
      junior?: boolean;
    }
  | {
      kind: "bigMoment";
      momentLabel: string;
      playerName: string;
      runs?: number | null;
      balls?: number | null;
      boundaryDetail?: string | null;
      oppositionName?: string | null;
      inningsLabel?: string | null;
      liveScore?: string | null;
      oversChaseLine?: string | null;
      equation?: string | null;
      photoUrl?: string | null;
      /**
       * The match this happened in, as its result card holds it (central
       * drafts): every match label (both scores, the result, venue, logos,
       * the innings lists) then works on this card too.
       */
      match?: CardMatch | null;
      /** JUNIOR card: forces the junior brown palette + junior labels. */
      junior?: boolean;
    }
  | {
      kind: "newSigning";
      playerFirstName: string;
      playerLastName: string;
      role?: string | null;
      formerClub?: string | null;
      headline?: string;
      season?: string | null;
      photoUrl?: string | null;
    }
  | {
      kind: "countdown";
      /** Admin may set this by hand ("2") or it is computed from the fixture. */
      daysToGo: string;
      eventLabel: string;
      hypeLine1?: string | null;
      hypeLine2?: string | null;
      dateVenue?: string | null;
      fixtureLine?: string | null;
    }
  | {
      kind: "clubLeaderboard";
      title: string;
      subtitle?: string | null;
      season: string;
      category: ClubLeaderboardCategory;
      leaders: ClubLeaderboardLeader[];
      /** JUNIOR card: forces the junior brown palette + junior labels. */
      junior?: boolean;
    }
  | ({
      /** Game day: every grade the club plays this round (Club Kit). */
      kind: "roundFixtures";
      roundLabel: string;
      date: string;
      fixtures: RoundFixture[];
      /** JUNIOR card: forces the junior palette. */
      junior?: boolean;
    } & SetSlideFields)
  | {
      /** A collectable player trading card (Club Kit). */
      kind: "tradingCard";
      playerName: string;
      role?: string | null;
      capNumber?: string | number | null;
      season?: string | null;
      /** Up to four stats, e.g. Matches / Runs / Wickets / Average. */
      stats: { label: string; value: string }[];
      photoUrl?: string | null;
      /**
       * The player's season shirt number (season shirt numbers, U8), stamped
       * server-side on auto drafts; absent = no number, and the card shows no
       * badge (never a placeholder or the cap number).
       */
      shirtNumber?: string | null;
    }
  | ({
      /**
       * A round of team lists (balanced card sets): posts as a cover naming
       * every team, then one team-list card per team.
       */
      kind: "teamListRound";
      roundLabel: string;
      date: string;
      teams: RoundTeam[];
      /** Whose teams these are ("MEN'S", "WOMEN'S"); the cover names them. */
      audience?: string;
      /** The design every team card in the set uses. */
      design?: TeamListDesign;
    } & SetSlideFields)
  | {
      /**
       * Junior highlights (Club Kit). Always junior: the juniors palette, and
       * names print as first name + surname initial only.
       */
      kind: "juniorHighlights";
      grade: string;
      roundLabel: string;
      highlights: JuniorHighlight[];
    }
  | {
      /**
       * One awards night slide (plan 2026-12-23-001, Phase 3). Drawn only by
       * the awards night builder and presenter, at 16:9: deliberately left out
       * of `CARD_KINDS`, so no Social Studio picker ever offers it.
       */
      kind: "awardSlide";
      /** Which layout: a title, a section heading, free text, nominees or a winner reveal. */
      design: AwardSlideDesign;
      /** Small line over the headline (the award and season, "GRADE AWARDS"). */
      eyebrow?: string;
      /** The big line: the night's title, a section, the award or the winner's name. */
      headline: string;
      /** A supporting line (the award's name on a reveal, a stat line, the venue). */
      subline?: string;
      /** A longer paragraph (a citation, a welcome message). */
      body?: string;
      /** The nominees, in order (nominees layout). */
      names?: string[];
      /** The winner's photo (reveal layout). */
      photoUrl?: string | null;
      /** Sponsor logos (sponsors layout), presenting sponsor first. */
      logos?: string[];
    }
  | {
      /** A club announcement: a headline the admin writes (no stats). */
      kind: "announcement";
      headline: string;
      /** Small line over the headline ("CLUB NEWS", "REGISTRATIONS"). */
      eyebrow?: string;
      /** One supporting line under it (dates, a link, who to contact). */
      subline?: string;
    }
  | {
      /** Thanks a sponsor: its artwork, name and a line about it. */
      kind: "sponsor";
      /** "2026/27" — the season the sponsorship is for. */
      seasonLabel: string;
      sponsorName: string;
      /** e.g. "Supporting our community". */
      tagline?: string;
      /** The sponsor's logo or artwork. */
      sponsorLogoUrl?: string | null;
    }
  | ({
      /**
       * A round's results with both scores and the best players per grade
       * (after the White Knights results summary).
       */
      kind: "resultsSummary";
      /** "SATURDAY 10TH OCTOBER 2026". */
      dateLabel: string;
      roundLabel?: string;
      results: GradeResult[];
      junior?: boolean;
    } & SetSlideFields)
  | {
      /** The round's best performers across the club's grades, with photos. */
      kind: "teamOfWeek";
      /** "SENIOR TEAM OF THE WEEK". */
      title: string;
      /** "10 OCTOBER 2026". */
      dateLabel: string;
      players: TeamOfWeekPlayer[];
    }
  | {
      /**
       * An award winner (plan 2026-12-23-001, Phase 6): the award and season
       * over the winner's name, a line about them and their photo. Drafted for
       * each winner when the club publishes its awards night results.
       */
      kind: "awardWinner";
      /** "Club Champion". */
      awardTitle: string;
      /** "2026/27". */
      seasonLabel: string;
      /** The winner (joint winners each get their own card). */
      playerName: string;
      /** A stat line or a short citation; optional. */
      line?: string | null;
      /** "Club awards"; optional. */
      category?: string | null;
      photoUrl?: string | null;
    };

/** One grade's result on a results-summary card. */
/** A player card's match: its result card input, without the kind. */
export type CardMatch = Omit<Extract<ShareCardInput, { kind: "matchSummary" }>, "kind"> & {
  /** Names and crests already resolved by the server's content builder. */
  namesResolved?: boolean;
};

export type GradeResult = {
  grade: string;
  clubName: string;
  clubScore: string;
  oppName: string;
  oppScore: string;
  /** "won" | "lost" | "draw" | "noResult" (washed out, abandoned, forfeit). */
  outcome: "won" | "lost" | "draw" | "noResult";
  /** Shown instead of the scores when there's no result ("WASHED OUT"). */
  note?: string;
  /** The club's best two batters and bowlers: "A. Bremner" / "32* (34)". */
  bat1Name?: string;
  bat1Figure?: string;
  bat2Name?: string;
  bat2Figure?: string;
  bowl1Name?: string;
  bowl1Figure?: string;
  bowl2Name?: string;
  bowl2Figure?: string;
};

/** One player in a team of the week. */
export type TeamOfWeekPlayer = {
  name: string;
  /** "110*", "5/28", "46 & 2/12". */
  figure: string;
  grade: string;
  /** "(C)", "(WK)". */
  role?: string;
  photoUrl?: string | null;
};

/**
 * One team in a round of team lists: exactly a `teamList` card's fields plus
 * the grade it is for (which also decides its section: junior teams are never
 * on the same post as senior teams).
 */
export type RoundTeam = {
  grade: string;
  gradeRound: string;
  competitionLine: string;
  venueDateTime: string;
  players: TeamListPlayer[];
  /** As on a `teamList` card: "shirt" when the club shows season shirt numbers. */
  numbering?: TeamListNumbering;
  squadPhotoUrl?: string | null;
} & TeamListMatchParts;

/** Team-list designs a card can ask for by name. */
export type TeamListDesign = "team-list" | "starting-xi";

/** A team list's match in parts, for designs that set it out separately (Starting XI). */
export type TeamListMatchParts = {
  roundLabel?: string;
  opponent?: string;
  venue?: string;
  date?: string;
  startTime?: string;
};

/** One grade's fixture on a game-day card. */
export type RoundFixture = { grade: string; opponent: string; venue: string; startTime: string };

/** One junior highlight: the player, what they did, and the figure. */
export type JuniorHighlight = { name: string; note: string; figure: string };

/** What a Club Leaderboard ranks each grade by. */
export type ClubLeaderboardCategory = "Runs" | "Wickets" | "Catches" | "Dismissals";

export type CardKind = ShareCardInput["kind"];

/** The awards night slide layouts (`awardSlide.design`). */
export type AwardSlideDesign =
  | "award-title"
  | "award-section"
  | "award-text"
  | "award-nominees"
  | "award-reveal"
  | "award-winner"
  | "award-sponsors";

/** Every card a Social Studio picker can offer (awards night slides are not one). */
export type SocialCardKind = Exclude<CardKind, "awardSlide">;

export const CARD_KINDS: SocialCardKind[] = [
  "milestone",
  "player",
  "record",
  "gradeLeader",
  "premiership",
  "debut",
  "century",
  "fiveFor",
  "matchSummary",
  "matchDay",
  "teamList",
  "weekendWrap",
  "ladder",
  "bigMoment",
  "newSigning",
  "countdown",
  "clubLeaderboard",
  "roundFixtures",
  "tradingCard",
  "juniorHighlights",
  "teamListRound",
  "announcement",
  "sponsor",
  "resultsSummary",
  "teamOfWeek",
  "awardWinner",
];

// A sponsor with an empty cardKinds list applies to every card type; otherwise
// it only appears on the listed kinds.
export const sponsorAppliesToKind = (
  cardKinds: string[] | null | undefined,
  kind: CardKind,
): boolean => !cardKinds || cardKinds.length === 0 || cardKinds.includes(kind);

// Theme as delivered by the API (`CardTheme`). Colors are hex strings; the two
// optional URLs add a background image and a custom logo. The renderer derives
// the muted / soft accent variants from these base colors.
export type CardTheme = {
  bgDark: string;
  bgPanel: string;
  accent: string;
  textLight: string;
  backgroundImageUrl?: string | null;
  logoUrl?: string | null;
};

// Built-in motion presets applied to a card.
// - "none"    — still card (no animation).
// - "fadeIn"  — whole-card fade (all elements together — the simple case).
// - "slideUp" — whole-card rise + fade (all elements together).
// - "popIn"   — each element scales/pops in independently, staggered.
// - "wipe"    — each element is revealed left→right, staggered.
// - "stagger" — each element slides up + fades in one-by-one (staggered list).
// - "countUp" — each element fades in and numeric values tick up from zero.
// On built-in cards every preset now animates the real layer model, so elements
// can enter independently; fadeIn/slideUp keep zero stagger for the simple case.
export type MotionPreset =
  "none" | "fadeIn" | "slideUp" | "popIn" | "wipe" | "stagger" | "countUp" | "matchReveal";

export type PhotoPlacement = "feature" | "headshot";

// Focal point (0-1, 0.5 = centred) + zoom (>= 1) for a feature photo. Lets the
// club drag/zoom to choose what stays in frame across every card size.
export type PhotoTransform = {
  focalX: number;
  focalY: number;
  zoom: number;
};

export const DEFAULT_PHOTO_TRANSFORM: PhotoTransform = {
  focalX: 0.5,
  focalY: 0.5,
  zoom: 1,
};

export type RenderOptions = {
  size: CardSize;
  sponsors?: CardSponsor[];
  clubUrl?: string;
  hashtag?: string;
  theme?: CardTheme | null;
  /**
   * Official club brand (logo + colours) from the clubs register, sourced from
   * the social-settings bundle. The renderer uses its logo when no theme logo is
   * set; falls back to the built-in HALLS_HEAD_BRAND when omitted.
   */
  brand?: HallsHeadBrand | null;
  /**
   * Overrides the photo baked into the input. When omitted, the renderer falls
   * back to the input's own `photoUrl`; pass `null` to force no photo.
   */
  photoUrl?: string | null;
  /**
   * "headshot" (default) keeps the existing small circular portrait; "feature"
   * promotes the photo to a full-bleed hero/background with a dark scrim.
   */
  photoPlacement?: PhotoPlacement;
  /**
   * Focal point + zoom for a "feature" photo so the club can drag/zoom to keep
   * the subject in frame. Ignored for headshot placement and theme backgrounds.
   */
  photoTransform?: PhotoTransform | null;
  /**
   * A custom uploaded "bring your own" template. When provided, the card is
   * rendered from the template's flattened background + data-bound slots
   * instead of the built-in layout. The sponsor strip is still overlaid.
   */
  template?: CardTemplate | null;
  /**
   * Built-in motion preset for animated cards. When omitted, falls back to the
   * template's own `motionPreset` (if a template is used) and otherwise "none".
   * Ignored by the still PNG renderer (`renderShareCard`).
   */
  motionPreset?: MotionPreset;
  /**
   * Total clip length in milliseconds for animated cards (preview + video + GIF
   * export). Clamped to a safe band (see `clampDuration`) and defaulted to
   * `DEFAULT_DURATION_MS` when omitted. Ignored by the still PNG renderer.
   */
  durationMs?: number;
  /**
   * Animation speed multiplier (0.5 = slow … 2 = fast, 1 = default). Compresses
   * each element's entrance + the per-element stagger so the motion finishes
   * sooner (and holds longer) without changing the clip length. Clamped 0.5–2.
   */
  speed?: number;
  /**
   * A saved per-card-kind layer layout from the card design studio. When present
   * (and non-empty), each built-in element is repositioned/restacked/hidden by
   * its matching `element` entry and any `image`/`sticker`/`text` entries are
   * drawn as extra layers. Omitted / empty = the pixel-identical built-in layout.
   * Ignored for matchSummary + custom-template cards (they keep their own paths).
   */
  layout?: CardLayoutLayer[] | null;
  /**
   * Background music for animated VIDEO export (and the live preview's optional
   * sound toggle). Admin-authored only; omitted / null = silent (unchanged).
   * `url` is a storage object path served via /api/storage. The clip uses a
   * window of the track starting at `trimStartMs`, looped if shorter than the
   * clip. Ignored by the still PNG renderer and the GIF export (GIF has no
   * audio). A failed load degrades gracefully to a silent clip — never throws.
   */
  audio?: CardAudioSpec | null;
};

/** Resolved background-music selection for an animated clip. */
export type CardAudioSpec = {
  /** Storage object path (served via /api/storage/...). */
  url: string;
  /** Playback gain, 0–1 (1 = full track volume). */
  volume: number;
  /** Offset into the source track where the clip's audio window begins (ms). */
  trimStartMs: number;
};
