import type { AwardMechanism, StatAwardRule } from "@workspace/api-client-react";

export type AwardFormValues = {
  key: string;
  title: string;
  description: string;
  displayOrder: number;
  votingEnabled: boolean;
  mechanism: AwardMechanism;
  published: boolean;
  pointsGrade: string | null;
  // Awards night (plan 2026-12-23-001, U1b).
  grade: string | null;
  category: string | null;
  sponsorId: number | null;
  presenterName: string | null;
  /** The rule for a stat award; null for every other kind. */
  statRule?: StatAwardRule | null;
};

export type WinnerFormValues = {
  season: number;
  playerId: number | null;
  playerIds?: number[];
  recipients?: { playerId: number; name: string }[];
  name: string;
  displayOrder: number;
  published: boolean;
  // Awards night (U1b): what's read out, the slide photo and stat line.
  citation?: string;
  photoUrl?: string | null;
  statLineOverride?: string | null;
};
