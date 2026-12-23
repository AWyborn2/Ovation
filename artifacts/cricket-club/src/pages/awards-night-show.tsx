import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRoute, useSearch } from "wouter";
import {
  getGetAwardsNightShowByTokenQueryKey,
  getGetAwardsNightShowQueryKey,
  useGetAwardsNightShow,
  useGetAwardsNightShowByToken,
  type AwardsNightShow,
} from "@workspace/api-client-react";
import { AwardSlideCard } from "@/components/awards-night/award-slide-card";
import { SLIDE_TYPE_LABEL, titleSublineFor } from "@/components/awards-night/labels";
import {
  clampStep,
  fitWidescreen,
  formatElapsed,
  keyAction,
  showSteps,
  slideStep,
  type ShowAction,
  type ShowStep,
} from "@/components/awards-night/show-steps";
import { useShowSync, type ShowPosition } from "@/components/awards-night/use-show-sync";

/**
 * The awards night show (plan 2026-12-23-001, Phase 4), full screen.
 *
 * - `/present/:token` is the night itself: the secret presenter link, no
 *   sign-in, served only while the deck is ready or presented.
 * - `/admin/awards-night/:id/rehearse` is a rehearsal for the club's admins,
 *   at any status.
 * - `?view=presenter` on either is the presenter view for the laptop: this
 *   slide, the next one, the notes, the winner's name before the reveal and a
 *   clock. It keeps any audience screen open in the same browser in step.
 *
 * Clickers and keyboards both work: Page Down / Right / Space next, Page Up /
 * Left back, B or . blanks the screen, F full screen.
 */
export default function AwardsNightShowPage() {
  const [isLive, liveParams] = useRoute("/present/:token");
  const [, rehearseParams] = useRoute("/admin/awards-night/:id/rehearse");
  const token = isLive ? (liveParams?.token ?? "") : "";
  const id = Number(rehearseParams?.id ?? 0);
  const presenter = new URLSearchParams(useSearch()).get("view") === "presenter";
  useNoReferrer();

  // Load once: a refetch mid-show must never jump the screen.
  const steady = {
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  } as const;
  const live = useGetAwardsNightShowByToken(token, {
    query: {
      ...steady,
      enabled: token !== "",
      queryKey: getGetAwardsNightShowByTokenQueryKey(token),
    },
  });
  const rehearsal = useGetAwardsNightShow(id, {
    query: {
      ...steady,
      enabled: token === "" && id > 0,
      queryKey: getGetAwardsNightShowQueryKey(id),
    },
  });
  const q = token ? live : rehearsal;

  useEffect(() => {
    if (q.data) document.title = q.data.title;
  }, [q.data]);

  if (q.isLoading) return <Message text="Loading the show…" />;
  if (q.isError || !q.data) {
    return (
      <Message
        text={
          token
            ? "This presenter link isn't working. Check the night is marked Ready, or ask the club's admin for a new link."
            : "This awards night couldn't be loaded."
        }
      />
    );
  }

  const base = token
    ? `/present/${encodeURIComponent(token)}`
    : `/admin/awards-night/${id}/rehearse`;
  return (
    <Show
      show={q.data}
      rehearsal={token === ""}
      presenter={presenter}
      channelName={`ovation-awards-night:${token || `rehearse-${id}`}`}
      audiencePath={base}
    />
  );
}

/** The secret code is in this page's address: never send it on as a referrer. */
function useNoReferrer() {
  useEffect(() => {
    const meta = document.createElement("meta");
    meta.name = "referrer";
    meta.content = "no-referrer";
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);
}

function Message({ text }: { text: string }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-black p-8 text-center text-lg text-white/80">
      <p role="status">{text}</p>
    </div>
  );
}

function useViewport() {
  const [size, setSize] = useState(() => ({
    width: typeof window === "undefined" ? 1280 : window.innerWidth,
    height: typeof window === "undefined" ? 720 : window.innerHeight,
  }));
  useEffect(() => {
    const on = () => setSize({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return size;
}

/** Keep the screen awake for the night, where the browser allows it. */
function useWakeLock() {
  useEffect(() => {
    type Sentinel = { release: () => Promise<void> };
    const nav = navigator as Navigator & {
      wakeLock?: { request: (t: "screen") => Promise<Sentinel> };
    };
    let lock: Sentinel | null = null;
    const take = () => {
      if (document.visibilityState !== "visible" || !nav.wakeLock) return;
      nav.wakeLock
        .request("screen")
        .then((l) => {
          lock = l;
        })
        .catch(() => undefined);
    };
    take();
    document.addEventListener("visibilitychange", take);
    return () => {
      document.removeEventListener("visibilitychange", take);
      void lock?.release().catch(() => undefined);
    };
  }, []);
}

function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  else void document.documentElement.requestFullscreen?.().catch(() => undefined);
}

interface ShowProps {
  show: AwardsNightShow;
  rehearsal: boolean;
  presenter: boolean;
  channelName: string;
  audiencePath: string;
}

function Show({ show, rehearsal, presenter, channelName, audiencePath }: ShowProps) {
  const steps = useMemo(() => showSteps(show.slides), [show.slides]);
  const [position, move] = useShowSync(channelName);
  const step = clampStep(position.step, steps.length);
  useWakeLock();

  const act = useCallback(
    (action: ShowAction) => {
      const go = (n: number) => move({ step: clampStep(n, steps.length), blank: false });
      switch (action) {
        case "next":
          // From a blank screen, the first press brings the slide back.
          if (position.blank) move({ step, blank: false });
          else go(step + 1);
          break;
        case "prev":
          go(step - 1);
          break;
        case "first":
          go(0);
          break;
        case "last":
          go(steps.length - 1);
          break;
        case "blank":
          move({ step, blank: !position.blank });
          break;
        case "fullscreen":
          toggleFullscreen();
          break;
      }
    },
    [move, position.blank, step, steps.length],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      const action = keyAction(e.key);
      if (!action) return;
      e.preventDefault();
      act(action);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [act]);

  if (steps.length === 0) return <Message text="This awards night has no slides to show." />;

  const ctx = {
    show,
    titleSubline: titleSublineFor(show.venue, show.eventDate),
  };
  return presenter ? (
    <PresenterView
      {...ctx}
      steps={steps}
      position={{ step, blank: position.blank }}
      act={act}
      move={move}
      rehearsal={rehearsal}
      audiencePath={audiencePath}
    />
  ) : (
    <AudienceView
      {...ctx}
      steps={steps}
      position={{ step, blank: position.blank }}
      act={act}
      rehearsal={rehearsal}
    />
  );
}

/** One step of the show drawn as its real slide. */
function ShowSlide({
  show,
  titleSubline,
  at,
  width,
}: {
  show: AwardsNightShow;
  titleSubline: string;
  at: ShowStep;
  width: number;
}) {
  const slide = show.slides[at.slide];
  const award = show.awards.find((a) => a.id === slide.awardId);
  return (
    <AwardSlideCard
      slide={slide}
      awards={show.awards}
      nominees={award?.nominees ?? []}
      season={show.season}
      revealed={at.revealed}
      titleSubline={titleSubline}
      width={width}
    />
  );
}

/** The TV: the slide, as big as the screen allows, and nothing else. */
function AudienceView({
  show,
  titleSubline,
  steps,
  position,
  act,
  rehearsal,
}: {
  show: AwardsNightShow;
  titleSubline: string;
  steps: ShowStep[];
  position: ShowPosition;
  act: (a: ShowAction) => void;
  rehearsal: boolean;
}) {
  const viewport = useViewport();
  const box = fitWidescreen(viewport.width, viewport.height);
  const [idle, setIdle] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    const wake = () => {
      setIdle(false);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setIdle(true), 2500);
    };
    wake();
    window.addEventListener("mousemove", wake);
    return () => {
      window.removeEventListener("mousemove", wake);
      window.clearTimeout(timer.current);
    };
  }, []);

  const current = steps[position.step];
  const next = steps[position.step + 1];
  return (
    <div
      className="relative flex h-screen w-screen select-none items-center justify-center overflow-hidden bg-black"
      style={{ cursor: idle ? "none" : "default" }}
      onClick={() => act("next")}
      onContextMenu={(e) => {
        e.preventDefault();
        act("prev");
      }}
      data-testid="audience-screen"
    >
      {!position.blank && current && (
        <div style={{ width: box.width, height: box.height }} aria-live="polite">
          <ShowSlide show={show} titleSubline={titleSubline} at={current} width={box.width} />
        </div>
      )}
      {/* The next step drawn out of sight, so its photo is loaded before the click. */}
      {next && (
        <div aria-hidden className="pointer-events-none absolute -left-[200vw] top-0 opacity-0">
          <ShowSlide show={show} titleSubline={titleSubline} at={next} width={box.width} />
        </div>
      )}
      {rehearsal && (
        <span className="absolute left-3 top-3 rounded bg-amber-500/90 px-2 py-0.5 text-xs font-semibold text-black">
          Rehearsal
        </span>
      )}
      {!idle && (
        <div
          className="absolute bottom-3 right-3 flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs text-white/80 backdrop-blur"
          onClick={(e) => e.stopPropagation()}
        >
          <span className="tabular-nums">
            Slide {(current?.slide ?? 0) + 1} of {show.slides.length}
          </span>
          <button type="button" className="underline" onClick={toggleFullscreen}>
            Full screen (F)
          </button>
        </div>
      )}
    </div>
  );
}

/** The laptop: this slide, the next one, notes, the winner before the reveal, a clock. */
function PresenterView({
  show,
  titleSubline,
  steps,
  position,
  act,
  move,
  rehearsal,
  audiencePath,
}: {
  show: AwardsNightShow;
  titleSubline: string;
  steps: ShowStep[];
  position: ShowPosition;
  act: (a: ShowAction) => void;
  move: (p: ShowPosition) => void;
  rehearsal: boolean;
  audiencePath: string;
}) {
  const viewport = useViewport();
  const currentWidth = Math.max(320, Math.floor(Math.min(viewport.width * 0.58, 1100)));
  const nextWidth = Math.max(220, Math.floor(Math.min(viewport.width * 0.3, 520)));
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const current = steps[position.step];
  const next = steps[position.step + 1];
  const slide = show.slides[current.slide];
  const award = show.awards.find((a) => a.id === slide.awardId);
  const winners = (award?.winners ?? [])
    .filter((w) => w.season === show.season)
    .sort((a, b) => a.displayOrder - b.displayOrder || a.id - b.id)
    .map((w) => w.name)
    .join(" & ");

  const openAudience = () => {
    const base = import.meta.env.BASE_URL.replace(/\/$/, "");
    window.open(`${base}${audiencePath}`, "ovation-awards-night-audience", "popup");
  };

  return (
    <div className="flex min-h-screen flex-col bg-neutral-950 text-white">
      <header className="flex flex-wrap items-center gap-3 border-b border-white/10 px-4 py-2">
        <h1 className="min-w-0 flex-1 truncate text-base font-semibold">{show.title}</h1>
        {rehearsal && (
          <span className="rounded bg-amber-500/90 px-2 py-0.5 text-xs font-semibold text-black">
            Rehearsal
          </span>
        )}
        <span className="tabular-nums text-sm text-white/70" aria-label="Time since start">
          {formatElapsed(now - startedAt)}
        </span>
        <button
          type="button"
          className="rounded border border-white/20 px-2 py-1 text-xs hover:bg-white/10"
          onClick={() => {
            setStartedAt(Date.now());
            setNow(Date.now());
          }}
        >
          Reset clock
        </button>
        <button
          type="button"
          className="rounded bg-white px-3 py-1 text-xs font-semibold text-black hover:bg-white/90"
          onClick={openAudience}
        >
          Open audience screen
        </button>
        <button
          type="button"
          className="rounded border border-white/20 px-2 py-1 text-xs hover:bg-white/10"
          onClick={toggleFullscreen}
        >
          Full screen
        </button>
      </header>

      <main className="flex flex-1 flex-wrap gap-4 p-4">
        <section aria-label="On screen now" className="space-y-2">
          <p className="text-xs uppercase tracking-wide text-white/60">
            On screen now · slide {current.slide + 1} of {show.slides.length}
            {position.blank ? " · screen blanked" : ""}
          </p>
          <div className={position.blank ? "opacity-30" : ""}>
            <ShowSlide show={show} titleSubline={titleSubline} at={current} width={currentWidth} />
          </div>
        </section>

        <aside className="min-w-[240px] flex-1 space-y-4">
          <div className="space-y-1">
            <p className="text-xs uppercase tracking-wide text-white/60">Next</p>
            {next ? (
              <ShowSlide show={show} titleSubline={titleSubline} at={next} width={nextWidth} />
            ) : (
              <p className="text-sm text-white/60">End of the show.</p>
            )}
          </div>

          <div className="space-y-1 rounded-md bg-white/5 p-3">
            <p className="text-sm font-semibold">{SLIDE_TYPE_LABEL[slide.type]}</p>
            {award && (
              <p className="text-sm text-white/80">
                {award.title}
                {award.presenterName ? ` · presented by ${award.presenterName}` : ""}
              </p>
            )}
            {slide.type === "reveal" && !current.revealed && (
              <p className="text-sm text-amber-300" role="status">
                {winners
                  ? `Next click reveals: ${winners}`
                  : "No winner recorded: the next click shows that."}
              </p>
            )}
          </div>

          <div className="space-y-1">
            <p className="text-xs uppercase tracking-wide text-white/60">Notes</p>
            <p className="whitespace-pre-wrap text-lg leading-snug">
              {slide.notes?.trim() || <span className="text-white/50">No notes.</span>}
            </p>
          </div>
        </aside>
      </main>

      <footer className="flex items-center justify-center gap-3 border-t border-white/10 p-3">
        <button
          type="button"
          className="rounded border border-white/20 px-5 py-3 text-base hover:bg-white/10 disabled:opacity-40"
          onClick={() => act("prev")}
          disabled={position.step === 0}
        >
          ← Back
        </button>
        <button
          type="button"
          className="rounded border border-white/20 px-5 py-3 text-base hover:bg-white/10"
          onClick={() => act("blank")}
          aria-pressed={position.blank}
        >
          {position.blank ? "Show screen" : "Blank screen"}
        </button>
        <button
          type="button"
          className="rounded border border-white/20 px-4 py-3 text-sm hover:bg-white/10"
          onClick={() => move({ step: slideStep(steps, position.step, 1), blank: false })}
          disabled={!next}
        >
          Skip slide
        </button>
        <button
          type="button"
          className="rounded bg-white px-6 py-3 text-base font-semibold text-black hover:bg-white/90 disabled:opacity-40"
          onClick={() => act("next")}
          disabled={!next && !position.blank}
        >
          Next →
        </button>
      </footer>
    </div>
  );
}
