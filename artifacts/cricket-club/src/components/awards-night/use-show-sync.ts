import { useCallback, useEffect, useRef, useState } from "react";

/** Where the show is: which step, and whether the screen is blanked. */
export interface ShowPosition {
  step: number;
  blank: boolean;
}

type Message =
  { kind: "position"; from: string; position: ShowPosition } | { kind: "hello"; from: string };

const isPosition = (p: unknown): p is ShowPosition =>
  typeof p === "object" &&
  p !== null &&
  typeof (p as ShowPosition).step === "number" &&
  typeof (p as ShowPosition).blank === "boolean";

/**
 * The show's position, kept the same in every window of this browser that
 * shows the same night (plan 2026-12-23-001, Phase 4): the presenter view on
 * the laptop and the audience screen on the TV follow each other through a
 * BroadcastChannel, with no server in between. A window that opens late asks
 * the others where they are. Where BroadcastChannel is missing, the window
 * simply runs on its own.
 */
export function useShowSync(channelName: string): [ShowPosition, (next: ShowPosition) => void] {
  const [position, setPosition] = useState<ShowPosition>({ step: 0, blank: false });
  const positionRef = useRef(position);
  positionRef.current = position;
  const channelRef = useRef<BroadcastChannel | null>(null);
  const idRef = useRef(Math.random().toString(36).slice(2));

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(channelName);
    channelRef.current = channel;
    channel.onmessage = (e: MessageEvent<Message>) => {
      const msg = e.data;
      if (!msg || msg.from === idRef.current) return;
      if (msg.kind === "hello") {
        channel.postMessage({
          kind: "position",
          from: idRef.current,
          position: positionRef.current,
        } satisfies Message);
      } else if (msg.kind === "position" && isPosition(msg.position)) {
        setPosition(msg.position);
      }
    };
    channel.postMessage({ kind: "hello", from: idRef.current } satisfies Message);
    return () => {
      channel.close();
      channelRef.current = null;
    };
  }, [channelName]);

  const move = useCallback((next: ShowPosition) => {
    setPosition(next);
    channelRef.current?.postMessage({
      kind: "position",
      from: idRef.current,
      position: next,
    } satisfies Message);
  }, []);

  return [position, move];
}
