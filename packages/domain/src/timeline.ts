export type TimelineMediaKind = "VIDEO" | "IMAGE" | "AUDIO";
export type TimelineTrack = "visual" | "audio";

export interface TimelineClip {
  readonly id: string;
  readonly path: string;
  readonly kind: TimelineMediaKind;
  readonly startMs: number;
  readonly inMs: number;
  readonly durationMs: number | null;
  readonly sourceDurationMs?: number;
}

export interface ProgramTimeline {
  readonly visual: readonly TimelineClip[];
  readonly audio: readonly TimelineClip[];
}

export const EMPTY_TIMELINE: ProgramTimeline = { visual: [], audio: [] };
export const MAX_TIMELINE_MS = 9_999_000;
export const MIN_CLIP_MS = 100;

export function timelineMediaKind(path: string): TimelineMediaKind | null {
  if (/\.(mp4|webm|mov|m4v)$/i.test(path)) return "VIDEO";
  if (/\.(png|jpe?g|webp|gif)$/i.test(path)) return "IMAGE";
  if (/\.(mp3|wav|m4a|aac|ogg)$/i.test(path)) return "AUDIO";
  return null;
}

export function trackForClip(clip: TimelineClip): TimelineTrack {
  return clip.kind === "AUDIO" ? "audio" : "visual";
}

export function clipEnd(clip: TimelineClip): number {
  return clip.durationMs === null ? Infinity : clip.startMs + clip.durationMs;
}

export function resizeTimelineClip(clip: TimelineClip, edge: "start" | "end", positionMs: number): TimelineClip {
  if (clip.durationMs === null) return clip;

  const fromStart = edge === "start";
  const anchor = fromStart ? clipEnd(clip) : clip.startMs;
  const requested = fromStart ? anchor - positionMs : positionMs - anchor;
  const available = clip.kind === "IMAGE" ? Infinity : (clip.sourceDurationMs ?? clip.inMs + clip.durationMs) - clip.inMs;
  const limit = Math.min(available, fromStart ? anchor : MAX_TIMELINE_MS - anchor);
  const durationMs = Math.min(limit, Math.max(MIN_CLIP_MS, Math.round(requested)));

  return { ...clip, startMs: fromStart ? anchor - durationMs : anchor, durationMs };
}

export function timelineEnd(timeline: ProgramTimeline): number {
  return [...timeline.visual, ...timeline.audio].reduce((end, clip) =>
    Math.max(end, clip.startMs + (clip.durationMs ?? 0)), 0);
}

export function clipAt(track: readonly TimelineClip[], positionMs: number): TimelineClip | undefined {
  return track.find((clip) => clip.startMs <= positionMs && positionMs < clipEnd(clip));
}

export function visualAt(timeline: ProgramTimeline, positionMs: number): TimelineClip | undefined {
  for (let index = timeline.visual.length - 1; index >= 0; index--) {
    const clip = timeline.visual[index]!;
    if (clip.startMs <= positionMs) return clip;
  }
  return undefined;
}

export function normalizeTimeline(timeline: ProgramTimeline): ProgramTimeline {
  if (!Array.isArray(timeline?.visual) || !Array.isArray(timeline?.audio)) throw new Error("时间轴必须包含画面轨和音频轨。");
  const ids = new Set<string>();

  function normalizeTrack(clips: readonly TimelineClip[], track: TimelineTrack): readonly TimelineClip[] {
    const result = clips.map((clip) => {
      if (!clip || typeof clip.id !== "string" || !clip.id || ids.has(clip.id)) throw new Error("时间轴片段标识无效。");
      ids.add(clip.id);
      const path = typeof clip.path === "string" ? clip.path.trim().replaceAll("\\", "/") : "";
      if (!path || timelineMediaKind(path) !== clip.kind || trackForClip(clip) !== track) throw new Error("素材与轨道类型不匹配。");
      if (!Number.isSafeInteger(clip.startMs) || clip.startMs < 0 || clip.startMs > MAX_TIMELINE_MS) throw new Error("片段起点超出可用范围。");
      if (!Number.isSafeInteger(clip.inMs) || clip.inMs < 0) throw new Error("片段裁入点无效。");

      const { durationMs, sourceDurationMs } = clip;
      if (durationMs === null) {
        if (clip.kind !== "IMAGE") throw new Error("只有末尾图片可以保持到节目结束。");
      } else if (!Number.isSafeInteger(durationMs) || durationMs < MIN_CLIP_MS || clip.startMs + durationMs > MAX_TIMELINE_MS) {
        throw new Error("片段时长或结束位置超出范围。");
      }
      if (clip.kind === "IMAGE" && clip.inMs !== 0) throw new Error("图片无需设置裁入点。");
      if (clip.kind !== "IMAGE" && (durationMs === null || !Number.isSafeInteger(sourceDurationMs) || clip.inMs + durationMs > (sourceDurationMs ?? 0))) {
        throw new Error("裁剪范围超出源文件时长。");
      }

      return {
        id: clip.id, path, kind: clip.kind, startMs: clip.startMs, inMs: clip.inMs, durationMs,
        ...(clip.kind !== "IMAGE" && sourceDurationMs !== undefined ? { sourceDurationMs } : {})
      };
    }).sort((left, right) => left.startMs - right.startMs);

    for (let index = 1; index < result.length; index++) {
      if (clipEnd(result[index - 1]!) > result[index]!.startMs) throw new Error("同一轨道的片段不能重叠。");
    }
    return result;
  }

  return { visual: normalizeTrack(timeline.visual, "visual"), audio: normalizeTrack(timeline.audio, "audio") };
}
