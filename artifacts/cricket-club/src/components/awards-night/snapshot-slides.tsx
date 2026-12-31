import type { CSSProperties, ReactNode } from "react";
import { ACHIEVEMENT_TITLE, type AchievementData, type VoteRoundData } from "./slide-data";

/**
 * The two animated slide types (awards night part 2), drawn in the club's
 * colours at 16:9. Every size is in `cqw` (a share of the slide's own width),
 * so the same markup fills a TV, the presenter's small preview and the builder.
 *
 * A vote round has two states. Before the click: who polled this round, beside
 * the ladder as it stood. After it: the ladder moves to its new order. The
 * component stays mounted between the two, so the rows glide (CSS transitions).
 */
export interface SlideBrand {
  name?: string | null;
  logoUrl?: string | null;
  backgroundColour?: string | null;
  primaryColour?: string | null;
}

const HEX = /^#[0-9a-f]{6}$/i;
function isDark(hex: string): boolean {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.6;
}

function Frame({
  brand,
  width,
  className,
  label,
  children,
}: {
  brand: SlideBrand | null | undefined;
  width?: number;
  className?: string;
  label: string;
  children: ReactNode;
}) {
  const bg =
    brand?.backgroundColour && HEX.test(brand.backgroundColour)
      ? brand.backgroundColour
      : "#0b1f3a";
  const accent =
    brand?.primaryColour && HEX.test(brand.primaryColour) ? brand.primaryColour : "#f5b800";
  const dark = isDark(bg);
  const style = {
    width: width ?? "100%",
    aspectRatio: "16 / 9",
    containerType: "inline-size",
    background: bg,
    color: dark ? "#ffffff" : "#111827",
    "--an-accent": accent,
    "--an-on-accent": isDark(accent) ? "#ffffff" : "#111827",
    "--an-soft": dark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.06)",
    "--an-muted": dark ? "rgba(255,255,255,0.65)" : "rgba(0,0,0,0.6)",
  } as CSSProperties;
  return (
    <div
      className={`relative overflow-hidden ${className ?? ""}`}
      style={style}
      role="img"
      aria-label={label}
      data-testid="snapshot-slide"
    >
      <div className="absolute inset-0" style={{ padding: "3.2cqw 4cqw" }}>
        {children}
      </div>
      {brand?.logoUrl && (
        <img
          src={brand.logoUrl}
          alt=""
          className="absolute object-contain"
          style={{ right: "3cqw", top: "2.4cqw", width: "6cqw", height: "6cqw" }}
        />
      )}
    </div>
  );
}

const ROW = 3.55; // one ladder row, in cqw

export function VoteRoundSlide({
  data,
  revealed,
  brand,
  width,
  className,
}: {
  data: VoteRoundData;
  /** False: the votes are read out and the ladder is as it stood. */
  revealed: boolean;
  brand?: SlideBrand | null;
  width?: number;
  className?: string;
}) {
  const rows = [
    ...data.ladder.map((l, i) => ({
      name: l.name,
      rank: l.rank,
      before: l.previousIndex,
      after: i as number | null,
      totalBefore: l.total - l.gained,
      totalAfter: l.total,
      gained: l.gained,
    })),
    ...data.dropped.map((d) => ({
      name: d.name,
      rank: 0,
      before: d.previousIndex as number | null,
      after: null as number | null,
      totalBefore: d.total,
      totalAfter: d.total,
      gained: 0,
    })),
  ];
  // Level players share a place before the move too (1, 1, 3).
  const placeBefore = (r: (typeof rows)[number]) =>
    1 + rows.filter((o) => o.before != null && o.totalBefore > r.totalBefore).length;
  const leader = revealed && data.final ? data.ladder.filter((l) => l.rank === 1) : [];
  return (
    <Frame
      brand={brand}
      width={width}
      className={className}
      label={`${data.title}, ${data.grade}, ${data.label}`}
    >
      <p
        className="font-semibold uppercase"
        style={{ fontSize: "1.25cqw", letterSpacing: "0.18em", color: "var(--an-accent)" }}
      >
        {data.title} · {data.grade}
      </p>
      <h2
        className="font-display font-bold uppercase leading-none"
        style={{ fontSize: "5cqw", marginTop: "0.6cqw" }}
      >
        {data.label}
      </h2>
      {data.match && (
        <p
          className="absolute"
          data-testid="vote-round-match"
          style={{ right: "4cqw", top: "3.4cqw", fontSize: "1.5cqw", opacity: 0.75 }}
        >
          {data.match}
        </p>
      )}

      <div
        className="absolute flex"
        style={{ left: "4cqw", right: "4cqw", top: "13.5cqw", bottom: "3cqw", gap: "4cqw" }}
      >
        <div style={{ width: "38%" }}>
          <p
            className="font-semibold uppercase"
            style={{ fontSize: "1.15cqw", letterSpacing: "0.14em", color: "var(--an-muted)" }}
          >
            Votes this round
          </p>
          <ul style={{ marginTop: "1cqw" }}>
            {[...data.votes].reverse().map((v, i) => (
              <li
                key={v.name}
                className="an-vote flex items-center"
                style={{
                  gap: "1.2cqw",
                  marginBottom: "1cqw",
                  animationDelay: `${400 + i * 700}ms`,
                }}
              >
                <span
                  className="flex shrink-0 items-center justify-center rounded-full font-bold tabular-nums"
                  style={{
                    width: "4.2cqw",
                    height: "4.2cqw",
                    fontSize: "2.3cqw",
                    background: "var(--an-accent)",
                    color: "var(--an-on-accent)",
                  }}
                >
                  {v.votes}
                </span>
                <span className="truncate font-semibold" style={{ fontSize: "2.5cqw" }}>
                  {v.name}
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div className="relative flex-1">
          <p
            className="font-semibold uppercase"
            style={{ fontSize: "1.15cqw", letterSpacing: "0.14em", color: "var(--an-muted)" }}
          >
            {data.final && revealed ? "Final count" : "Leaderboard"}
          </p>
          <div
            className="relative"
            style={{ marginTop: "0.8cqw", height: `${ROW * 10}cqw` }}
            data-testid="vote-ladder"
          >
            {rows.map((r) => {
              const at = revealed ? r.after : r.before;
              const slot = at ?? r.after ?? r.before ?? 0;
              const top = revealed && r.rank === 1;
              return (
                <div
                  key={r.name}
                  className="an-ladder-row absolute left-0 right-0 flex items-center rounded"
                  data-shown={at != null}
                  style={{
                    top: `${slot * ROW}cqw`,
                    height: `${ROW - 0.45}cqw`,
                    padding: "0 1.2cqw",
                    gap: "1cqw",
                    opacity: at == null ? 0 : 1,
                    background: top ? "var(--an-accent)" : "var(--an-soft)",
                    color: top ? "var(--an-on-accent)" : undefined,
                  }}
                >
                  <span
                    className="tabular-nums"
                    style={{ width: "2.2cqw", fontSize: "1.5cqw", opacity: 0.75 }}
                  >
                    {revealed ? r.rank || "" : placeBefore(r)}
                  </span>
                  <span className="flex-1 truncate font-semibold" style={{ fontSize: "1.85cqw" }}>
                    {r.name}
                  </span>
                  {revealed && r.gained > 0 && (
                    <span
                      className="an-gain font-semibold tabular-nums"
                      style={{ fontSize: "1.3cqw", opacity: 0.85 }}
                    >
                      +{r.gained}
                    </span>
                  )}
                  <span
                    className="text-right font-bold tabular-nums"
                    style={{ width: "3.4cqw", fontSize: "2.1cqw" }}
                  >
                    {revealed ? r.totalAfter : r.totalBefore}
                  </span>
                </div>
              );
            })}
            {rows.every((r) => (revealed ? r.after : r.before) == null) && (
              <p style={{ fontSize: "1.6cqw", color: "var(--an-muted)" }}>The count starts here.</p>
            )}
          </div>
        </div>
      </div>
      {leader.length > 0 && (
        <span className="sr-only">Winner: {leader.map((l) => l.name).join(" and ")}</span>
      )}
    </Frame>
  );
}

function ballClass(mark: string): string {
  if (mark === "W") return "an-ball an-ball-wicket";
  if (mark === "4" || mark === "6") return "an-ball an-ball-boundary";
  return "an-ball";
}

/** Every ball's entrance delay: the whole innings plays in about 12 seconds. */
function ballDelay(index: number, total: number): number {
  const each = Math.min(110, 12000 / Math.max(1, total));
  return 900 + Math.round(index * each);
}

export function AchievementSlide({
  data,
  brand,
  width,
  className,
}: {
  data: AchievementData;
  brand?: SlideBrand | null;
  width?: number;
  className?: string;
}) {
  const overs = data.overs ?? [];
  const totalBalls = overs.reduce((n, o) => n + o.length, 0);
  // Many overs: smaller marks, so a long hundred still fits the slide.
  const size = totalBalls > 150 ? 1.25 : totalBalls > 90 ? 1.55 : 1.9;
  let seen = 0;
  return (
    <Frame
      brand={brand}
      width={width}
      className={className}
      label={`${ACHIEVEMENT_TITLE[data.kind]}: ${data.playerName}, ${data.headline}`}
    >
      <div className="flex h-full" style={{ gap: "3.5cqw" }}>
        {data.photoUrl && (
          <img
            src={data.photoUrl}
            alt=""
            className="shrink-0 rounded object-cover"
            style={{ width: "26cqw", height: "100%" }}
          />
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <p
            className="font-semibold uppercase"
            style={{ fontSize: "1.25cqw", letterSpacing: "0.18em", color: "var(--an-accent)" }}
          >
            {ACHIEVEMENT_TITLE[data.kind]}
            {data.grade ? ` · ${data.grade}` : ""}
          </p>
          <h2
            className="truncate font-display font-bold uppercase leading-none"
            style={{ fontSize: "4.6cqw", marginTop: "0.7cqw" }}
          >
            {data.playerName}
          </h2>
          <p
            className="font-bold tabular-nums"
            style={{ fontSize: "3.3cqw", marginTop: "1cqw", color: "var(--an-accent)" }}
          >
            {data.headline}
          </p>
          <p style={{ fontSize: "1.6cqw", marginTop: "0.4cqw", color: "var(--an-muted)" }}>
            {[data.matchLabel, data.detail].filter(Boolean).join(" · ")}
          </p>
          {overs.length > 0 && (
            <div
              className="flex flex-wrap content-start overflow-hidden"
              style={{ marginTop: "1.8cqw", gap: `${size * 0.45}cqw ${size * 0.7}cqw`, flex: 1 }}
              data-testid="ball-by-ball"
            >
              {overs.map((over, o) => (
                <span
                  key={o}
                  className="inline-flex items-center rounded"
                  style={{
                    gap: `${size * 0.16}cqw`,
                    padding: `${size * 0.2}cqw ${size * 0.35}cqw`,
                    background: "var(--an-soft)",
                  }}
                >
                  {[...over].map((mark, b) => (
                    <span
                      key={b}
                      className={`${ballClass(mark)} inline-flex items-center justify-center rounded-full font-bold tabular-nums`}
                      style={{
                        width: `${size}cqw`,
                        height: `${size}cqw`,
                        fontSize: `${size * 0.62}cqw`,
                        animationDelay: `${ballDelay(seen++, totalBalls)}ms`,
                      }}
                    >
                      {mark === "." ? "•" : mark}
                    </span>
                  ))}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </Frame>
  );
}
