import { describe, expect, it } from "vitest";
import { createProgramDraft, createRuntimeSnapshot, getRuntimeElapsedMs, transitionRuntime } from "./runtime.js";
import { clipAt, EMPTY_TIMELINE, normalizeTimeline, resizeTimelineClip, timelineEnd, visualAt, type TimelineClip } from "./timeline.js";

const video: TimelineClip = { id: "video", kind: "VIDEO", path: "video.webm", startMs: 2_000, inMs: 1_000, durationMs: 3_000, sourceDurationMs: 9_000 };
const image: TimelineClip = { id: "image", kind: "IMAGE", path: "ready.png", startMs: 0, inMs: 0, durationMs: 2_000 };
const music: TimelineClip = { id: "music", kind: "AUDIO", path: "track.wav", startMs: 1_000, inMs: 0, durationMs: 6_000, sourceDurationMs: 6_000 };

describe("two-track timeline", () => {
  it("normalizes the order and allows external audio over a visual clip", () => {
    const timeline = normalizeTimeline({ visual: [video, image], audio: [music] });
    expect(timeline.visual).toEqual([image, video]);
    expect(clipAt(timeline.visual, 2_000)).toBe(timeline.visual[1]);
    expect(clipAt(timeline.audio, 2_000)).toBe(timeline.audio[0]);
    expect(clipAt(timeline.visual, 5_000)).toBeUndefined();
    expect(visualAt(timeline, 6_000)?.id).toBe("video");
    expect(timelineEnd(timeline)).toBe(7_000);
  });

  it("rejects overlapping clips, unsupported material, and out-of-source trims", () => {
    expect(() => normalizeTimeline({ ...EMPTY_TIMELINE, visual: [{ ...image, durationMs: 2_001 }, video] })).toThrow(/重叠/);
    expect(() => normalizeTimeline({ ...EMPTY_TIMELINE, visual: [{ ...image, durationMs: null }, video] })).toThrow(/重叠/);
    expect(() => normalizeTimeline({ ...EMPTY_TIMELINE, audio: [{ ...music, path: "cover.png" }] })).toThrow(/类型/);
    expect(() => normalizeTimeline({ ...EMPTY_TIMELINE, visual: [{ ...video, inMs: 8_000 }] })).toThrow(/裁剪/);
    expect(timelineEnd(normalizeTimeline({ visual: [{ ...image, durationMs: null }], audio: [music] }))).toBe(7_000);
  });

  it("stops resizing at the source limit and checks overlap on the clamped clip", () => {
    const resized = resizeTimelineClip(video, "end", 12_000);
    expect(resized).toMatchObject({ startMs: 2_000, durationMs: 8_000, inMs: 1_000 });
    const next = { ...image, startMs: 10_000 };
    expect(normalizeTimeline({ ...EMPTY_TIMELINE, visual: [resized, next] }).visual).toEqual([resized, next]);
    expect(() => normalizeTimeline({ ...EMPTY_TIMELINE, visual: [resized, { ...next, startMs: 9_999 }] })).toThrow(/重叠/);

    const later = { ...video, startMs: 10_000 };
    expect(resizeTimelineClip(later, "start", 0)).toMatchObject({ startMs: 5_000, durationMs: 8_000, inMs: 1_000 });
  });

  it("keeps the source in-point when shortening from either edge", () => {
    const untrimmed = { ...video, inMs: 0 };
    expect(resizeTimelineClip(untrimmed, "start", 4_000)).toMatchObject({ startMs: 4_000, inMs: 0, durationMs: 1_000 });
    expect(resizeTimelineClip(untrimmed, "end", 3_000)).toMatchObject({ startMs: 2_000, inMs: 0, durationMs: 1_000 });
    expect(resizeTimelineClip(video, "start", 4_000).inMs).toBe(1_000);
  });

  it("stages a clip while ready, pauses a live jump, and checkpoints the reported cursor", () => {
    const program = { ...createProgramDraft("p"), timeline: normalizeTimeline({ visual: [image, video], audio: [music] }) };
    const initial = createRuntimeSnapshot({ projectId: "show", showName: "show", configurationRevision: 1, programs: [program] });
    const now = { now: "2026-12-12T12:00:00.000Z" };
    const staged = transitionRuntime(initial, { type: "FORCE_JUMP_TIMELINE", programId: "p", clipId: "video" }, now);
    expect(staged.snapshot.state).toMatchObject({ programStatus: "READY", timelinePositionMs: 2_000 });
    const started = transitionRuntime(staged.snapshot, { type: "START_PROGRAM" }, now).snapshot;
    const later = { now: "2026-12-12T12:00:02.000Z" };
    const sought = transitionRuntime(started, { type: "SEEK_PROGRAM_TIMELINE", programId: "p", positionMs: 4_000 }, later).snapshot;
    expect(getRuntimeElapsedMs(sought, Date.parse(later.now))).toBe(2_000);
    expect(sought.state).toMatchObject({ programStatus: "PLAYING", timelinePositionMs: 4_000 });
    const jumped = transitionRuntime(sought, { type: "FORCE_JUMP_TIMELINE", programId: "p", clipId: "music" }, later);
    expect(jumped.snapshot.state).toMatchObject({ programStatus: "PAUSED", timelinePositionMs: 1_000, elapsedMs: 2_000 });
    expect(jumped.event).toMatchObject({ type: "PROGRAM_TIMELINE_JUMPED", timelinePositionMs: 1_000 });
    const resumed = transitionRuntime(jumped.snapshot, { type: "RESUME_PROGRAM" }, later).snapshot;
    const paused = transitionRuntime(resumed, { type: "PAUSE_PROGRAM" }, { ...later, observedTimelinePositionMs: 1_700 });
    expect(paused.snapshot.state.timelinePositionMs).toBe(1_700);
    const reprepared = transitionRuntime(paused.snapshot, { type: "FORCE_JUMP", programId: "p" }, later).snapshot;
    expect(reprepared.state).toMatchObject({ programStatus: "READY", timelinePositionMs: 0 });
  });
});
