import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Where the show is: which slide (by id, never by click count), whether a
 * reveal has shown its winner, and whether the screen is blanked.
 */
export interface ShowPosition {
  slideId: string | null;
  revealed: boolean;
  blank: boolean;
}

export type ShowRole = "presenter" | "audience";

type Message =
  /** A person moved the show in some window. */
  | { kind: "move"; from: string; fingerprint: string; position: ShowPosition }
  /** A window opened and asks where the show is. */
  | { kind: "hello"; from: string; fingerprint: string }
  /** A presenter view says where the show is (on opening, and to a hello). */
  | {
      kind: "state";
      from: string;
      fingerprint: string;
      startedAt: number;
      position: ShowPosition;
    };

const isPosition = (p: unknown): p is ShowPosition =>
  typeof p === "object" &&
  p !== null &&
  (typeof (p as ShowPosition).slideId === "string" || (p as ShowPosition).slideId === null) &&
  typeof (p as ShowPosition).revealed === "boolean" &&
  typeof (p as ShowPosition).blank === "boolean";

/** How long a new audience screen waits, blank, to hear from a presenter view. */
export const AUDIENCE_WAIT_MS = 1000;

function readStored(key: string): ShowPosition | null {
  try {
    const raw = sessionStorage.getItem(key);
    const p: unknown = raw ? JSON.parse(raw) : null;
    return isPosition(p) ? p : null;
  } catch {
    return null;
  }
}

/** A short fingerprint of the show's data, so windows of different versions never mix. */
export function showFingerprint(value: unknown): string {
  const text = JSON.stringify(value);
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/**
 * The show's position, kept the same in every window of this browser that
 * shows the same night (plan 2026-12-23-001, Phase 4), through a
 * BroadcastChannel with no server in between.
 *
 * - Only presenter views answer a window that opens late, and the newest
 *   presenter view leads: a tab left open from a rehearsal never takes over.
 * - A new audience screen starts blank until a presenter view says where the
 *   show is (or, with none open, after a moment).
 * - Windows showing different versions of the slides (a slide edited since one
 *   opened) never follow each other: `mismatch` says so, and the audience
 *   screen goes blank rather than risk showing a winner early.
 * - Each window remembers its place across a reload (sessionStorage).
 */
export function useShowSync({
  channelName,
  role,
  fingerprint,
  initial,
}: {
  channelName: string;
  role: ShowRole;
  fingerprint: string;
  initial: ShowPosition;
}): {
  position: ShowPosition;
  move: (next: ShowPosition) => void;
  mismatch: boolean;
  waiting: boolean;
} {
  const storageKey = `${channelName}:${fingerprint}`;
  const [position, setPosition] = useState<ShowPosition>(() => {
    const stored = readStored(storageKey) ?? initial;
    return role === "audience" ? { ...stored, blank: true } : stored;
  });
  const [waiting, setWaitingState] = useState(role === "audience");
  const waitingRef = useRef(role === "audience");
  const setWaiting = useCallback((w: boolean) => {
    waitingRef.current = w;
    setWaitingState(w);
  }, []);
  const [mismatch, setMismatch] = useState(false);
  const positionRef = useRef(position);
  positionRef.current = position;
  const channelRef = useRef<BroadcastChannel | null>(null);
  const idRef = useRef(Math.random().toString(36).slice(2));
  const startedAtRef = useRef(Date.now());
  /** The newest presenter view this window has followed. */
  const leaderRef = useRef(role === "presenter" ? startedAtRef.current : 0);

  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(position));
    } catch {
      /* private mode: no memory across reloads */
    }
  }, [storageKey, position]);

  useEffect(() => {
    const me = idRef.current;
    let timer: number | undefined;
    if (role === "audience") {
      // No presenter view open: carry on from where this screen was (or the start).
      timer = window.setTimeout(() => {
        if (!waitingRef.current) return;
        setWaiting(false);
        setPosition((p) => ({ ...p, blank: false }));
      }, AUDIENCE_WAIT_MS);
    }
    if (typeof BroadcastChannel === "undefined") return () => window.clearTimeout(timer);
    const channel = new BroadcastChannel(channelName);
    channelRef.current = channel;
    const differs = (fp: string) => {
      if (fp === fingerprint) return false;
      setMismatch(true);
      if (role === "audience") setPosition((p) => ({ ...p, blank: true }));
      return true;
    };
    const state = (): Message => ({
      kind: "state",
      from: me,
      fingerprint,
      startedAt: startedAtRef.current,
      position: positionRef.current,
    });
    channel.onmessage = (e: MessageEvent<Message>) => {
      const msg = e.data;
      if (!msg || msg.from === me) return;
      if (msg.kind === "hello") {
        if (role === "presenter") channel.postMessage(state());
        return;
      }
      if (!isPosition(msg.position) || differs(msg.fingerprint)) return;
      if (msg.kind === "state") {
        // Follow only a presenter view newer than any followed so far.
        if (msg.startedAt <= leaderRef.current) return;
        leaderRef.current = msg.startedAt;
        setWaiting(false);
        setPosition(msg.position);
      } else {
        setWaiting(false);
        setPosition(msg.position);
      }
    };
    channel.postMessage({ kind: "hello", from: me, fingerprint } satisfies Message);
    if (role === "presenter") channel.postMessage(state());
    return () => {
      window.clearTimeout(timer);
      channel.close();
      channelRef.current = null;
    };
  }, [channelName, role, fingerprint, setWaiting]);

  const move = useCallback(
    (next: ShowPosition) => {
      setWaiting(false);
      setPosition(next);
      channelRef.current?.postMessage({
        kind: "move",
        from: idRef.current,
        fingerprint,
        position: next,
      } satisfies Message);
    },
    [fingerprint, setWaiting],
  );

  return { position, move, mismatch, waiting };
}
