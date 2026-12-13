import { useEffect, useState } from "react";
import { getRuntimeMediaPositionMs, type RuntimeSnapshot } from "@showos/domain";
import { readMediaDurationMs } from "./runtime-client";

function formatMediaTime(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function VideoProgress({ path, snapshot, now, onSeek }: {
  path: string;
  snapshot: RuntimeSnapshot;
  now: number;
  onSeek(positionMs: number): void;
}): React.JSX.Element {
  const [duration, setDuration] = useState<number | null>(null);
  const [pending, setPending] = useState<number | null>(null);
  useEffect(() => {
    let active = true;
    void readMediaDurationMs(path, "VIDEO").then((value) => {
      if (active) setDuration(value);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [path]);

  const status = snapshot.state.programStatus;
  const canSeek = duration !== null && (status === "PLAYING" || status === "PAUSED");
  const position = Math.min(duration ?? 0, pending ?? getRuntimeMediaPositionMs(snapshot, now));
  function seek(): void {
    if (canSeek && pending !== null) onSeek(pending);
    setPending(null);
  }

  return <label className="runtime-video-progress">
    <span>视频进度</span>
    <input type="range" min={0} max={duration ?? 1} step={1} value={position}
      disabled={!canSeek} onChange={(event) => setPending(event.currentTarget.valueAsNumber)}
      onPointerUp={seek} onKeyUp={seek} onBlur={seek} />
    <output>{duration === null ? "时长不可用" : `${formatMediaTime(position)} / ${formatMediaTime(duration)}`}</output>
  </label>;
}
