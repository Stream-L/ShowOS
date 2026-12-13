import { useEffect, useRef } from "react";
import { getRuntimeMediaPositionMs, type RuntimeSnapshot } from "@showos/domain";

export function StageMedia({ src, kind, snapshot, useVideoPosition }: {
  src: string;
  kind: "VIDEO" | "AUDIO";
  snapshot: RuntimeSnapshot;
  useVideoPosition: boolean;
}): React.JSX.Element {
  const element = useRef<HTMLMediaElement | null>(null);
  const lastSeek = useRef<number | null>(null);
  const playing = snapshot.state.programStatus === "PLAYING";

  function sync(media: HTMLMediaElement): void {
    const revision = useVideoPosition ? snapshot.state.mediaSeekRevision ?? 0 : 0;
    if (useVideoPosition && revision !== lastSeek.current && media.readyState >= 1 && Number.isFinite(media.duration)) {
      media.currentTime = Math.min(media.duration, getRuntimeMediaPositionMs(snapshot) / 1000);
      lastSeek.current = revision;
    }
    if (playing) {
      if (media.paused && !media.ended) void media.play().catch(() => undefined);
    } else {
      media.pause();
    }
  }

  useEffect(() => {
    if (element.current) sync(element.current);
  }, [snapshot, playing]);

  const props = {
    ref: (media: HTMLMediaElement | null): void => { element.current = media; },
    src,
    preload: "auto" as const,
    muted: !playing,
    onLoadedMetadata: (event: React.SyntheticEvent<HTMLMediaElement>): void => sync(event.currentTarget)
  };

  return kind === "VIDEO" ? <video {...props} playsInline /> : <audio {...props} />;
}
