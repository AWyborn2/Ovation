import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRoute, useSearch } from "wouter";
import {
  getGetAwardsNightShowByTokenQueryKey,
  getGetAwardsNightShowQueryKey,
  useGetAwardsNightShow,
  useGetAwardsNightShowByToken,
  type AwardsNightShow,
  getGetJuniorAwardsNightShowByTokenQueryKey,
  getGetJuniorAwardsNightShowQueryKey,
  useGetJuniorAwardsNightShow,
  useGetJuniorAwardsNightShowByToken,
} from "@workspace/api-client-react";
import {
  DeckKindProvider,
  deckPaths,
  useDeckKind,
  type DeckKind,
} from "@/components/awards-night/deck-source";
import { AwardSlideCard } from "@/components/awards-night/award-slide-card";
import { SlideStage } from "@/components/awards-night/slide-stage";
import { entranceFor } from "@/components/awards-night/slide-transitions";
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
import {
  showFingerprint,
  useShowSync,
  type ShowPosition,
} from "@/components/awards-night/use-show-sync";

/**
 * The awards night show (plan 2026-12-23-001, Phase 4), full screen.
 *
 * - `/present/:token` is the night itself: the secret presenter link, no
 *   sign-in, served only while the deck is ready or presented.
 * - `/admin/awards-night/:id/rehearse` is a rehearsal for the club's admins,
 *   at any status.
 * - `?view=presenter` on either is the presenter view for the laptop: this
 *   slide, the next one, the notes, the winner's name before the reveal and a
 *   clock. It leads any audience screen open in the same browser.
 *
 * Clickers and keyboards both work: Page Down / Right / Space next, Page Up /
 * Left back, B or . blanks the screen, F full screen. The audience screen
 * moves only by key or from the presenter view, never by a click, so clicking
 * the TV window to bring it forward can't reveal a winner.
 */
export default function AwardsNightShowPage() {
  const [isLive, liveParams] = useRoute("/present/:token");
  const [, rehearseParams] = useRoute("/admin/awards-night/:id/rehearse");
  // A junior night (Phase 7) has its own link and rehearsal, served only by the
  // junior endpoints: a senior link never opens a junior show.
  const [isJuniorLive, juniorLiveParams] = useRoute("/juniors/present/:token");
  const [, juniorRehearseParams] = useRoute("/admin/junior-awards-night/:id/rehearse");
  const kind: DeckKind = isJuniorLive || juniorRehearseParams ? "junior" : "senior";
  const token = isLive
    ? (liveParams?.token ?? "")
    : isJuniorLive
      ? (juniorLiveParams?.token ?? "")
      : "";
  const id = Number((kind === "junior" ? juniorRehearseParams?.id : rehearseParams?.id) ?? 0);
  const presenter = new URLSearchParams(useSearch()).get("view") === "presenter";
  useNoReferrer();

  // Load once: a refetch mid-show must never jump the screen. Clubroom wifi
  // drops out, so a network error is retried; a 404 (wrong link, or the night
  // isn't Ready) is not.
  const steady = {
    retry: (count: number, err: unknown) => count < 3 && statusOf(err) !== 404,
    retryDelay: (n: number) => Math.min(500 * 2 ** n, 4000),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  } as const;
  const senior = kind === "senior";
  const live = useGetAwardsNightShowByToken(token, {
    query: {
      ...steady,
      enabled: senior && token !== "",
      queryKey: getGetAwardsNightShowByTokenQueryKey(token),
    },
  });
  const rehearsal = useGetAwardsNightShow(id, {
    query: {
      ...steady,
      enabled: senior && token === "" && id > 0,
      queryKey: getGetAwardsNightShowQueryKey(id),
    },
  });
  const juniorLive = useGetJuniorAwardsNightShowByToken(token, {
    query: {
      ...steady,
      enabled: !senior && token !== "",
      queryKey: getGetJuniorAwardsNightShowByTokenQueryKey(token),
    },
  });
  const juniorRehearsal = useGetJuniorAwardsNightShow(id, {
    query: {
      ...steady,
      enabled: !senior && token === "" && id > 0,
      queryKey: getGetJuniorAwardsNightShowQueryKey(id),
    },
  });
  const q = senior ? (token ? live : rehearsal) : token ? juniorLive : juniorRehearsal;
  useShowTitle(q.data?.title);

  if (q.isLoading) return <Message text="Loading the show…" />;
  if (q.isError || !q.data) {
    const notFound = statusOf(q.error) === 404;
    return (
      <Message
        text={
          notFound
            ? token
              ? "This presenter link isn't working. Check the night is marked Ready, or ask the club's admin for a new link."
              : "This awards night couldn't be found."
            : "The show couldn't be loaded. Check the internet connection and try again."
        }
        action={notFound ? undefined : { label: "Try again", onClick: () => void q.refetch() }}
      />
    );
  }

  const paths = deckPaths(kind);
  const base = token ? paths.present(token) : paths.rehearse(id);
  return (
    <DeckKindProvider value={kind}>
      <Show
        show={q.data}
        rehearsal={token === ""}
        presenter={presenter}
        channelName={`ovation-${kind === "junior" ? "junior-" : ""}awards-night:${token || `rehearse-${id}`}`}
        audiencePath={base}
      />
    </DeckKindProvider>
  );
}

function statusOf(err: unknown): number | undefined {
  const s = (err as { status?: unknown } | null)?.status;
  return typeof s === "number" ? s : undefined;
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

/** The deck's title in the browser tab, put back when the show closes. */
function useShowTitle(title: string | undefined) {
  useEffect(() => {
    if (!title) return;
    const before = document.title;
    document.title = title;
    return () => {
      document.title = before;
    };
  }, [title]);
}

function Message({
  text,
  action,
}: {
  text: string;
  action?: { label: string; onClick: () => void };
}) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-black p-8 text-center text-lg text-white/80">
      <p role="status">{text}</p>
      {action && (
        <button
          type="button"
          className="rounded bg-white px-4 py-2 text-base font-semibold text-black"
          onClick={action.onClick}
        >
          {action.label}
        </button>
      )}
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
    let done = false;
    const take = () => {
      if (done || document.visibilityState !== "visible" || !nav.wakeLock) return;
      nav.wakeLock
        .request("screen")
        .then((l) => {
          // Granted after the show closed: let it go straight away.
          if (done) void l.release().catch(() => undefined);
          else lock = l;
        })
        .catch(() => undefined);
    };
    take();
    document.addEventListener("visibilitychange", take);
    return () => {
      done = true;
      document.removeEventListener("visibilitychange", take);
      void lock?.release().catch(() => undefined);
    };
  }, []);
}

function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  else void document.documentElement.requestFullscreen?.().catch(() => undefined);
}

/** The step a position points at (by slide id), or the first step. */
function stepOf(show: AwardsNightShow, steps: readonly ShowStep[], p: ShowPosition): number {
  const slide = show.slides.findIndex((s) => s.id === p.slideId);
  if (slide < 0) return 0;
  const exact = steps.findIndex((s) => s.slide === slide && s.revealed === p.revealed);
  return exact >= 0
    ? exact
    : Math.max(
        0,
        steps.findIndex((s) => s.slide === slide),
      );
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
  // What the screen would print: windows holding different versions never mix.
  const fingerprint = useMemo(
    () =>
      showFingerprint({
        slides: show.slides.map((s) => [s.id, s.type, s.awardId ?? null]),
        awards: show.awards.map((a) => [a.id, a.winners.map((w) => [w.name, w.season])]),
      }),
    [show],
  );
  const positionAt = useCallback(
    (step: number, blank: boolean): ShowPosition => {
      const at = steps[clampStep(step, steps.length)];
      return {
        slideId: at ? show.slides[at.slide].id : null,
        revealed: at?.revealed ?? true,
        blank,
      };
    },
    [show.slides, steps],
  );
  const { position, move, mismatch, waiting } = useShowSync({
    channelName,
    role: presenter ? "presenter" : "audience",
    fingerprint,
    initial: positionAt(0, false),
  });
  const step = stepOf(show, steps, position);
  useWakeLock();

  const act = useCallback(
    (action: ShowAction) => {
      const go = (n: number) => move(positionAt(n, false));
      switch (action) {
        case "next":
          // From a blank screen, the first press brings the slide back.
          if (position.blank) move({ ...position, blank: false });
          else go(step + 1);
          break;
        case "prev":
          go(step - 1);
          break;
        case "first":
          go(0);
          break;
        case "last": {
          // The last slide's first step: never straight onto a revealed winner.
          const lastSlide = steps[steps.length - 1]?.slide;
          go(steps.findIndex((s) => s.slide === lastSlide));
          break;
        }
        case "blank":
          move({ ...positionAt(step, false), blank: !position.blank });
          break;
        case "fullscreen":
          toggleFullscreen();
          break;
      }
    },
    [move, position, positionAt, step, steps],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      // A held clicker button or key must not race through a reveal.
      if (e.repeat) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      // Space or Enter on a focused button presses that button, nothing more.
      if (t && /^(BUTTON|A)$/.test(t.tagName) && (e.key === " " || e.key === "Enter")) return;
      const action = keyAction(e.key);
      if (!action) return;
      e.preventDefault();
      act(action);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [act]);

  if (steps.length === 0) return <Message text="This awards night has no slides to show." />;

  const ctx = { show, titleSubline: titleSublineFor(show.venue, show.eventDate) };
  return presenter ? (
    <PresenterView
      {...ctx}
      steps={steps}
      step={step}
      position={position}
      act={act}
      goTo={(n) => move(positionAt(n, false))}
      mismatch={mismatch}
      rehearsal={rehearsal}
      audiencePath={audiencePath}
    />
  ) : (
    <AudienceView
      {...ctx}
      steps={steps}
      step={step}
      blank={position.blank || waiting || mismatch}
      rehearsal={rehearsal}
    />
  );
}

/** One step of the show drawn as its real slide, as the room sees it. */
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
      forAudience
    />
  );
}

/** Photos the next step shows, fetched ahead so they're ready on the click. */
function usePreloadPhotos(show: AwardsNightShow, next: ShowStep | undefined) {
  useEffect(() => {
    if (!next) return;
    const award = show.awards.find((a) => a.id === show.slides[next.slide]?.awardId);
    for (const w of award?.winners ?? []) {
      if (w.season === show.season && w.photoUrl) new Image().src = w.photoUrl;
    }
  }, [show, next]);
}

/** The TV: the slide, as big as the screen allows, and nothing else. */
function AudienceView({
  show,
  titleSubline,
  steps,
  step,
  blank,
  rehearsal,
}: {
  show: AwardsNightShow;
  titleSubline: string;
  steps: ShowStep[];
  step: number;
  blank: boolean;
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

  const current = steps[step];
  // Where the screen came from, to pick the entrance. A blanked screen coming
  // back counts as a fresh start (a fade).
  const last = useRef<{ step: number; blank: boolean } | null>(null);
  const from = last.current && !last.current.blank ? last.current.step : undefined;
  const entrance = current
    ? entranceFor(
        show.slides,
        from === undefined ? undefined : steps[from],
        current,
        from ?? 0,
        step,
      )
    : "none";
  useEffect(() => {
    last.current = { step, blank };
  }, [step, blank]);
  // Only the next step's photo is fetched ahead: never its words, so the
  // coming winner's name is nowhere in this page before the reveal.
  usePreloadPhotos(show, steps[step + 1]);
  return (
    <div
      className="relative flex h-screen w-screen select-none items-center justify-center overflow-hidden bg-black"
      style={{ cursor: idle ? "none" : "default" }}
      data-testid="audience-screen"
    >
      {!blank && current && (
        <SlideStage
          stepKey={`${show.slides[current.slide]?.id}:${current.revealed ? 1 : 0}`}
          entrance={entrance}
          width={box.width}
          height={box.height}
        >
          <ShowSlide show={show} titleSubline={titleSubline} at={current} width={box.width} />
        </SlideStage>
      )}
      {rehearsal && (
        <span className="absolute left-3 top-3 rounded bg-amber-500/90 px-2 py-0.5 text-xs font-semibold text-black">
          Rehearsal
        </span>
      )}
      {!idle && (
        <div className="absolute bottom-3 right-3 flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs text-white/80 backdrop-blur">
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
  step,
  position,
  act,
  goTo,
  mismatch,
  rehearsal,
  audiencePath,
}: {
  show: AwardsNightShow;
  titleSubline: string;
  steps: ShowStep[];
  step: number;
  position: ShowPosition;
  act: (a: ShowAction) => void;
  goTo: (step: number) => void;
  mismatch: boolean;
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
  const audienceRef = useRef<Window | null>(null);

  const current = steps[step];
  const next = steps[step + 1];
  const slide = show.slides[current.slide];
  const award = show.awards.find((a) => a.id === slide.awardId);
  const winners = (award?.winners ?? [])
    .filter((w) => w.season === show.season)
    .sort((a, b) => a.displayOrder - b.displayOrder || a.id - b.id)
    .map((w) => w.name)
    .join(" & ");
  const skipTo = slideStep(steps, step, 1);
  const kind = useDeckKind();

  const openAudience = () => {
    // Already open: bring it forward rather than reload it.
    if (audienceRef.current && !audienceRef.current.closed) {
      audienceRef.current.focus();
      return;
    }
    const base = import.meta.env.BASE_URL.replace(/\/$/, "");
    audienceRef.current = window.open(
      `${base}${audiencePath}`,
      // A junior and a senior show never share (or replace) one audience window.
      `ovation-${kind === "junior" ? "junior-" : ""}awards-night-audience`,
      "popup",
    );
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

      {mismatch && (
        <p role="alert" className="bg-amber-500 px-4 py-2 text-sm font-semibold text-black">
          The slides changed since one of the show windows opened, so the audience screen is blank.
          Reload this window and the audience screen to carry on.
        </p>
      )}

      <main className="flex flex-1 flex-wrap gap-4 p-4">
        <section aria-label="On screen now" className="space-y-2">
          <div className="flex items-center gap-3">
            <p className="text-xs uppercase tracking-wide text-white/60">
              On screen now · slide {current.slide + 1} of {show.slides.length}
              {position.blank ? " · screen blanked" : ""}
            </p>
            <label className="ml-auto flex items-center gap-2 text-xs text-white/60">
              Jump to
              <select
                className="rounded border border-white/20 bg-neutral-900 px-1 py-0.5 text-xs text-white"
                value={current.slide}
                onChange={(e) => {
                  const target = Number(e.target.value);
                  goTo(steps.findIndex((s) => s.slide === target));
                }}
              >
                {show.slides.map((s, i) => (
                  <option key={s.id} value={i}>
                    {i + 1}. {SLIDE_TYPE_LABEL[s.type]}
                    {s.awardId
                      ? `: ${show.awards.find((a) => a.id === s.awardId)?.title ?? ""}`
                      : s.heading
                        ? `: ${s.heading}`
                        : ""}
                  </option>
                ))}
              </select>
            </label>
          </div>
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
                  : "No winner recorded. The next click shows only the award's name."}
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
          disabled={step === 0}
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
          className="rounded border border-white/20 px-4 py-3 text-sm hover:bg-white/10 disabled:opacity-40"
          onClick={() => goTo(skipTo)}
          disabled={skipTo === step}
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
