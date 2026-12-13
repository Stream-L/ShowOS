import { describe, expect, it } from "vitest";
import { createDemoRuntime, DEMO_PROGRAMS } from "./demo-runtime.js";
import { createRuntimeSnapshot, DEFAULT_PROGRAM_ESTIMATE_MS, getProgramEstimatedDurationMs, getProgramPhaseImage, getRuntimeElapsedMs, getRuntimeMediaPositionMs, getRuntimeRemainingMs, InvalidRuntimeTransitionError, transitionRuntime } from "./runtime.js";

const context = { now: "2026-08-06T12:00:00.000Z", eventId: "event-1" };

it("uses the configured still only in the matching program phase", () => {
  const program = {
    ...DEMO_PROGRAMS[0]!,
    preStartBehavior: "IMAGE",
    preStartImagePath: "opening.png",
    postEndBehavior: "SHOW_COVER"
  } as const;
  expect(getProgramPhaseImage(program, "READY", "cover.png")).toBe("opening.png");
  expect(getProgramPhaseImage(program, "ENDED", "cover.png")).toBe("cover.png");
  expect(getProgramPhaseImage(program, "ENDED")).toBe("");
  expect(getProgramPhaseImage(program, "PLAYING", "cover.png")).toBeNull();
  expect(getProgramPhaseImage(program, "PAUSED", "cover.png")).toBeNull();
  expect(getProgramPhaseImage({ ...program, preStartBehavior: "POSTER" }, "READY")).toBeNull();
});

it("keeps the video seek offset independent from the program clock across pause and resume", () => {
  const initial = createRuntimeSnapshot({ projectId: "video", showName: "Video", configurationRevision: 1,
    programs: DEMO_PROGRAMS.slice(0, 1).map((program) => ({ ...program, mainStageLabel: "stage.webm" })) });
  const started = transitionRuntime(initial, { type: "START_PROGRAM" }, { now: "2026-12-12T00:00:00Z" }).snapshot;
  const paused = transitionRuntime(started, { type: "PAUSE_PROGRAM" }, { now: "2026-12-12T00:00:03Z" }).snapshot;
  const black = transitionRuntime(paused, { type: "SET_PAUSE_SCREEN", mode: "BLACK" }, { now: "2026-12-12T00:00:04Z" }).snapshot;
  const seek = transitionRuntime(black, { type: "SEEK_PROGRAM_MEDIA", programId: initial.programs[0]!.id, positionMs: 8000 }, { now: "2026-12-12T00:00:05Z" }).snapshot;
  expect(seek.state).toMatchObject({ pauseScreen: "BLACK", programStatus: "PAUSED", elapsedMs: 3000 });
  expect(getRuntimeMediaPositionMs(seek)).toBe(8000);
  const resumed = transitionRuntime(seek, { type: "RESUME_PROGRAM" }, { now: "2026-12-12T00:00:06Z" }).snapshot;
  expect(getRuntimeMediaPositionMs(resumed, Date.parse("2026-12-12T00:00:07Z"))).toBe(9000);
});

it("prepares a forced target at the beginning and waits for a manual start", () => {
  const programs = DEMO_PROGRAMS.slice(0, 2).map((program) => ({ ...program, mainStageLabel: `${program.id}.webm` }));
  const initial = createRuntimeSnapshot({ projectId: "jump", showName: "Jump", configurationRevision: 1, programs });
  const [first, target] = programs;
  const withSecondary = transitionRuntime(initial, { type: "CONTROL_SECONDARY_STAGE", action: "PLAY", resourcePath: "side.webm" }, context).snapshot;
  const started = transitionRuntime(withSecondary, { type: "START_PROGRAM" }, context).snapshot;
  const seek = transitionRuntime(started, { type: "SEEK_PROGRAM_MEDIA", programId: first!.id, positionMs: 8_000 }, context).snapshot;
  const later = { now: "2026-08-06T12:00:05.000Z" };
  const jump = transitionRuntime(seek, { type: "FORCE_JUMP", programId: target!.id }, context);
  expect(jump.event).toMatchObject({ type: "PROGRAM_JUMPED", programId: target!.id, previousStatus: "PLAYING", nextStatus: "READY" });
  expect(jump.snapshot.state).toMatchObject({
    currentProgramIndex: 1,
    programStatus: "READY",
    elapsedMs: 0,
    activeSince: null,
    mediaOffsetMs: 0,
    mediaSeekRevision: 0,
    playbackEpoch: 1,
    secondaryStage: withSecondary.state.secondaryStage
  });
  expect(getRuntimeMediaPositionMs(jump.snapshot, Date.parse(later.now))).toBe(0);

  const played = transitionRuntime(jump.snapshot, { type: "START_PROGRAM" }, later).snapshot;
  expect(played.state).toMatchObject({ programStatus: "PLAYING", activeSince: later.now });
  expect(getRuntimeMediaPositionMs(played, Date.parse(later.now))).toBe(0);
  expect(() => transitionRuntime(jump.snapshot, { type: "FORCE_JUMP", programId: "missing" }, context)).toThrow(RangeError);
});

describe("transitionRuntime", () => {
  it("starts only from READY and increments the revision once", () => {
    const initial = createDemoRuntime();
    const result = transitionRuntime(initial, { type: "START_PROGRAM" }, context);

    expect(result.event).toMatchObject({
      id: "event-1",
      revision: 19,
      type: "PROGRAM_STARTED",
      previousStatus: "READY",
      nextStatus: "PLAYING"
    });
    expect(result.snapshot.revision).toBe(19);
    expect(result.snapshot.state.programStatus).toBe("PLAYING");
    expect(initial.state.programStatus).toBe("READY");
  });

  it("supports the PLAYING -> PAUSED -> PLAYING -> ENDED chain", () => {
    const started = transitionRuntime(createDemoRuntime(), { type: "START_PROGRAM" }, context).snapshot;
    const paused = transitionRuntime(started, { type: "PAUSE_PROGRAM" }, context).snapshot;
    const resumed = transitionRuntime(paused, { type: "RESUME_PROGRAM" }, context).snapshot;
    const ended = transitionRuntime(resumed, { type: "END_PROGRAM" }, context).snapshot;

    expect(paused.state.programStatus).toBe("PAUSED");
    expect(resumed.state.programStatus).toBe("PLAYING");
    expect(ended.state.programStatus).toBe("ENDED");
  });

  it("keeps one authoritative clock across pause, resume, and reconnect", () => {
    const started = transitionRuntime(createDemoRuntime(), { type: "START_PROGRAM" }, { now: "2026-08-06T12:00:00.000Z" }).snapshot;
    expect(getRuntimeElapsedMs(started, Date.parse("2026-08-06T12:00:02.500Z"))).toBe(2_500);
    const paused = transitionRuntime(started, { type: "PAUSE_PROGRAM" }, { now: "2026-08-06T12:00:02.500Z" }).snapshot;
    expect(paused.state).toMatchObject({ elapsedMs: 2_500, activeSince: null });
    const resumed = transitionRuntime(paused, { type: "RESUME_PROGRAM" }, { now: "2026-08-06T12:00:04.000Z" }).snapshot;
    expect(getRuntimeElapsedMs(resumed, Date.parse("2026-08-06T12:00:05.000Z"))).toBe(3_500);
    const ended = transitionRuntime(resumed, { type: "END_PROGRAM" }, { now: "2026-08-06T12:00:05.000Z" }).snapshot;
    expect(ended.state).toMatchObject({ elapsedMs: 3_500, activeSince: null });
  });

  it("uses a five-minute estimate when a Program has no fixed duration", () => {
    const initial = createDemoRuntime();
    const current = initial.programs[initial.state.currentProgramIndex]!;
    const openDuration = { ...initial, programs: initial.programs.map((program) => program.id === current.id ? { ...program, expectedDurationMs: null } : program) };
    const started = transitionRuntime(openDuration, { type: "START_PROGRAM" }, { now: "2026-08-06T12:00:00.000Z" }).snapshot;

    expect(getProgramEstimatedDurationMs(started.programs[started.state.currentProgramIndex]!)).toBe(DEFAULT_PROGRAM_ESTIMATE_MS);
    expect(getRuntimeRemainingMs(started, Date.parse("2026-08-06T12:01:30.000Z"))).toBe(210_000);
  });

  it("prepares the next Program at a black-screen READY boundary", () => {
    const result = transitionRuntime(createDemoRuntime(), { type: "PREPARE_NEXT" }, context);

    expect(result.event.type).toBe("PROGRAM_JUMPED");
    expect(result.snapshot.state).toMatchObject({
      currentProgramIndex: 4,
      elapsedMs: 0,
      programStatus: "READY"
    });
    expect(result.snapshot.programs[4]?.preStartBehavior).toBe("BLACK");
  });

  it("rejects ENDED -> PLAYING", () => {
    const started = transitionRuntime(createDemoRuntime(), { type: "START_PROGRAM" }, context).snapshot;
    const ended = transitionRuntime(started, { type: "END_PROGRAM" }, context).snapshot;

    expect(() => transitionRuntime(ended, { type: "START_PROGRAM" }, context)).toThrow(
      InvalidRuntimeTransitionError
    );
  });

  it("allows the operator to re-prepare an ended Program", () => {
    const started = transitionRuntime(createDemoRuntime(), { type: "START_PROGRAM" }, context).snapshot;
    const ended = transitionRuntime(started, { type: "END_PROGRAM" }, context).snapshot;
    const prepared = transitionRuntime(ended, { type: "PREPARE_PROGRAM", programIndex: ended.state.currentProgramIndex }, context).snapshot;

    expect(prepared.state).toMatchObject({
      currentProgramIndex: ended.state.currentProgramIndex,
      programStatus: "READY",
      elapsedMs: 0,
      activeSince: null
    });
  });

  it("rejects preparing beyond the Runtime snapshot", () => {
    const initial = createDemoRuntime();
    const lastProgram = {
      ...initial,
      state: { ...initial.state, currentProgramIndex: initial.programs.length - 1 }
    };

    expect(() => transitionRuntime(lastProgram, { type: "PREPARE_NEXT" }, context)).toThrow(RangeError);
  });
});
