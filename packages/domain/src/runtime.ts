import { timelineEnd, type ProgramTimeline } from "./timeline.js";

export const PROGRAM_STATUSES = ["IDLE", "READY", "PLAYING", "PAUSED", "ENDED"] as const;
export type ProgramStatus = (typeof PROGRAM_STATUSES)[number];

export type RuntimeMode = "REHEARSAL" | "FORMAL";
export type RuntimeStatus = "CREATED" | "ACTIVE" | "COMPLETED" | "ABORTED";
export type ProgramRunMode = "MANUAL" | "MEDIA_DRIVEN";
export type StartPolicy = "MANUAL" | "AUTO_ON_READY";
type StageImageBehavior = "IMAGE" | "SHOW_COVER";
export type PreStartBehavior = "BLACK" | "HOLD_PREVIOUS" | "POSTER" | StageImageBehavior;
export type PauseScreen = "FREEZE" | "BLACK";
export type SecondaryStageAction = "SELECT" | "PLAY" | "PAUSE" | "BLACK";
export interface RuntimeSecondaryStage {
  readonly resourcePath: string;
  readonly status: "READY" | "PLAYING" | "PAUSED" | "BLACK";
  readonly playbackEpoch: number;
}
export type PostEndBehavior = "BLACK" | "HOLD_LAST_FRAME" | "KEEP_CONTENT" | StageImageBehavior;
export const DEFAULT_PROGRAM_ESTIMATE_MS = 5 * 60 * 1_000;

export interface RuntimeProgram {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly runMode: ProgramRunMode;
  readonly expectedDurationMs: number | null;
  readonly startPolicy: StartPolicy;
  readonly preStartBehavior: PreStartBehavior;
  readonly postEndBehavior: PostEndBehavior;
  readonly preStartImagePath?: string;
  readonly postEndImagePath?: string;
  readonly mainStageLabel: string;
  readonly secondaryStageLabel: string;
  readonly secondaryStageKind: "VIDEO" | "IMAGE" | "TEXT" | "AUDIO_COMPOSITION" | "HTML_WIDGET";
  readonly timeline?: ProgramTimeline;
}

export function createProgramDraft(id: string, name = "未命名节目"): RuntimeProgram {
  return {
    id,
    name,
    category: "未分类",
    runMode: "MANUAL",
    expectedDurationMs: DEFAULT_PROGRAM_ESTIMATE_MS,
    startPolicy: "MANUAL",
    preStartBehavior: "BLACK",
    postEndBehavior: "BLACK",
    mainStageLabel: "",
    secondaryStageLabel: "",
    secondaryStageKind: "TEXT"
  };
}

export interface RuntimeState {
  readonly status: RuntimeStatus;
  readonly programStatus: ProgramStatus;
  readonly currentProgramIndex: number;
  readonly elapsedMs: number;
  readonly activeSince: string | null;
  readonly pauseScreen?: PauseScreen;
  readonly mediaOffsetMs?: number;
  readonly mediaSeekRevision?: number;
  readonly playbackEpoch?: number;
  readonly timelinePositionMs?: number;
  readonly secondaryStage?: RuntimeSecondaryStage;
}

export interface RuntimeSnapshot {
  readonly runtimeId: string;
  readonly showName: string;
  readonly coverImagePath?: string;
  readonly mode: RuntimeMode;
  readonly configurationRevision: number;
  readonly revision: number;
  readonly programs: readonly RuntimeProgram[];
  readonly state: RuntimeState;
}

export interface RuntimeProjectInput {
  readonly projectId: string;
  readonly showName: string;
  readonly coverImagePath?: string;
  readonly configurationRevision: number;
  readonly programs: readonly RuntimeProgram[];
}

export type RuntimeEventType =
  | "PROGRAM_PREPARED"
  | "PROGRAM_STARTED"
  | "PROGRAM_PAUSED"
  | "PROGRAM_RESUMED"
  | "PROGRAM_ENDED"
  | "PROGRAM_JUMPED"
  | "PAUSE_SCREEN_CHANGED"
  | "PROGRAM_MEDIA_SEEKED"
  | "PROGRAM_TIMELINE_SEEKED"
  | "PROGRAM_TIMELINE_JUMPED"
  | "SECONDARY_STAGE_CHANGED";

export interface RuntimeEvent {
  readonly id: string;
  readonly runtimeId: string;
  readonly revision: number;
  readonly type: RuntimeEventType;
  readonly occurredAt: string;
  readonly actor: "OPERATOR";
  readonly programId: string;
  readonly previousStatus: ProgramStatus;
  readonly nextStatus: ProgramStatus;
  readonly timelinePositionMs?: number;
  readonly secondaryStage?: RuntimeSecondaryStage;
}

export type RuntimeCommand =
  | { readonly type: "PREPARE_PROGRAM"; readonly programIndex: number }
  | { readonly type: "START_PROGRAM" }
  | { readonly type: "PAUSE_PROGRAM" }
  | { readonly type: "RESUME_PROGRAM" }
  | { readonly type: "END_PROGRAM" }
  | { readonly type: "SET_PAUSE_SCREEN"; readonly mode: PauseScreen }
  | { readonly type: "SEEK_PROGRAM_MEDIA"; readonly programId: string; readonly positionMs: number }
  | { readonly type: "SEEK_PROGRAM_TIMELINE"; readonly programId: string; readonly positionMs: number }
  | { readonly type: "FORCE_JUMP_TIMELINE"; readonly programId: string; readonly clipId: string }
  | { readonly type: "PREPARE_NEXT" }
  | { readonly type: "FORCE_JUMP"; readonly programId: string }
  | { readonly type: "CONTROL_SECONDARY_STAGE"; readonly action: SecondaryStageAction; readonly resourcePath: string };

export interface TransitionContext {
  readonly now: string;
  readonly eventId?: string;
  readonly observedTimelinePositionMs?: number;
}

export interface RuntimeTransition {
  readonly event: RuntimeEvent;
  readonly snapshot: RuntimeSnapshot;
}

export const MIN_PROGRAM_DURATION_MS = 1_000;
export const MAX_PROGRAM_DURATION_MS = 9_999_000;

export function normalizeProgramDurationMs(value: number | null): number | null {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(MAX_PROGRAM_DURATION_MS, Math.max(MIN_PROGRAM_DURATION_MS, Math.round(value)))
    : null;
}

export function getProgramEstimatedDurationMs(program: RuntimeProgram): number {
  return normalizeProgramDurationMs(program.expectedDurationMs) ?? DEFAULT_PROGRAM_ESTIMATE_MS;
}

export function getRuntimeRemainingMs(snapshot: RuntimeSnapshot, nowMs = Date.now()): number {
  const program = snapshot.programs[snapshot.state.currentProgramIndex];
  if (!program) return 0;
  return Math.max(0, getProgramEstimatedDurationMs(program) - getRuntimeElapsedMs(snapshot, nowMs));
}

export class InvalidRuntimeTransitionError extends Error {
  readonly command: RuntimeCommand["type"];
  readonly status: ProgramStatus;

  constructor(command: RuntimeCommand["type"], status: ProgramStatus, message: string) {
    super(message);
    this.name = "InvalidRuntimeTransitionError";
    this.command = command;
    this.status = status;
  }
}

function assertProgramIndex(snapshot: RuntimeSnapshot, index: number): RuntimeProgram {
  const program = snapshot.programs[index];
  if (!program) {
    throw new RangeError(`Program index ${index} is outside the Runtime snapshot.`);
  }
  return program;
}

function invalid(snapshot: RuntimeSnapshot, command: RuntimeCommand): never {
  throw new InvalidRuntimeTransitionError(
    command.type,
    snapshot.state.programStatus,
    `${command.type} is invalid while the Program is ${snapshot.state.programStatus}.`
  );
}

export function transitionRuntime(
  snapshot: RuntimeSnapshot,
  command: RuntimeCommand,
  context: TransitionContext
): RuntimeTransition {
  const previousStatus = snapshot.state.programStatus;
  let currentProgramIndex = snapshot.state.currentProgramIndex;
  let nextStatus: ProgramStatus;
  let eventType: RuntimeEventType;
  let elapsedMs = snapshot.state.elapsedMs;
  let activeSince = snapshot.state.activeSince ?? null;
  let pauseScreen = snapshot.state.pauseScreen ?? "FREEZE";
  let mediaOffsetMs = snapshot.state.mediaOffsetMs ?? 0;
  let mediaSeekRevision = snapshot.state.mediaSeekRevision ?? 0;
  let playbackEpoch = snapshot.state.playbackEpoch ?? 0;
  let timelinePositionMs = snapshot.state.timelinePositionMs ?? 0;
  let secondaryStage = snapshot.state.secondaryStage;

  switch (command.type) {
    case "PREPARE_PROGRAM": {
      if (previousStatus !== "IDLE" && previousStatus !== "ENDED") invalid(snapshot, command);
      currentProgramIndex = command.programIndex;
      assertProgramIndex(snapshot, currentProgramIndex);
      nextStatus = "READY";
      eventType = "PROGRAM_PREPARED";
      mediaOffsetMs = 0;
      mediaSeekRevision = 0;
      playbackEpoch += 1;
      elapsedMs = 0;
      activeSince = null;
      break;
    }
    case "START_PROGRAM": {
      if (previousStatus !== "READY") invalid(snapshot, command);
      nextStatus = "PLAYING";
      eventType = "PROGRAM_STARTED";
      activeSince = context.now;
      break;
    }
    case "PAUSE_PROGRAM": {
      if (previousStatus !== "PLAYING") invalid(snapshot, command);
      nextStatus = "PAUSED";
      eventType = "PROGRAM_PAUSED";
      elapsedMs = getRuntimeElapsedMs(snapshot, Date.parse(context.now));
      activeSince = null;
      break;
    }
    case "RESUME_PROGRAM": {
      if (previousStatus !== "PAUSED") invalid(snapshot, command);
      nextStatus = "PLAYING";
      eventType = "PROGRAM_RESUMED";
      activeSince = context.now;
      break;
    }
    case "SET_PAUSE_SCREEN": {
      if (command.mode !== "FREEZE" && command.mode !== "BLACK") invalid(snapshot, command);
      pauseScreen = command.mode;
      nextStatus = previousStatus;
      eventType = "PAUSE_SCREEN_CHANGED";
      break;
    }
    case "SEEK_PROGRAM_TIMELINE":
    case "FORCE_JUMP_TIMELINE": {
      const program = assertProgramIndex(snapshot, currentProgramIndex);
      if (!program.timeline || command.programId !== program.id) invalid(snapshot, command);
      const jumping = command.type === "FORCE_JUMP_TIMELINE";
      if (previousStatus !== "PLAYING" && previousStatus !== "PAUSED" && !(jumping && previousStatus === "READY")) invalid(snapshot, command);
      const position = command.type === "SEEK_PROGRAM_TIMELINE" ? command.positionMs
        : [...program.timeline.visual, ...program.timeline.audio].find((clip) => clip.id === command.clipId)?.startMs;
      if (position === undefined || !Number.isSafeInteger(position) || position < 0 || position > timelineEnd(program.timeline)) invalid(snapshot, command);
      timelinePositionMs = position;
      mediaSeekRevision += 1;
      nextStatus = jumping && previousStatus === "PLAYING" ? "PAUSED" : previousStatus;
      if (jumping && previousStatus === "PLAYING") {
        elapsedMs = getRuntimeElapsedMs(snapshot, Date.parse(context.now));
        activeSince = null;
      }
      eventType = jumping ? "PROGRAM_TIMELINE_JUMPED" : "PROGRAM_TIMELINE_SEEKED";
      break;
    }
    case "SEEK_PROGRAM_MEDIA": {
      const program = assertProgramIndex(snapshot, currentProgramIndex);
      if ((previousStatus !== "PLAYING" && previousStatus !== "PAUSED")
        || command.programId !== program.id || !!program.timeline || !isProgramVideo(program.mainStageLabel)
        || !Number.isSafeInteger(command.positionMs) || command.positionMs < 0) invalid(snapshot, command);
      mediaOffsetMs = command.positionMs - getRuntimeElapsedMs(snapshot, Date.parse(context.now));
      mediaSeekRevision += 1;
      nextStatus = previousStatus;
      eventType = "PROGRAM_MEDIA_SEEKED";
      break;
    }
    case "END_PROGRAM": {
      if (previousStatus !== "PLAYING" && previousStatus !== "PAUSED") invalid(snapshot, command);
      nextStatus = "ENDED";
      eventType = "PROGRAM_ENDED";
      elapsedMs = getRuntimeElapsedMs(snapshot, Date.parse(context.now));
      activeSince = null;
      break;
    }
    case "FORCE_JUMP": {
      currentProgramIndex = snapshot.programs.findIndex((program) => program.id === command.programId);
      assertProgramIndex(snapshot, currentProgramIndex);
      nextStatus = "READY";
      eventType = "PROGRAM_JUMPED";
      elapsedMs = 0;
      activeSince = null;
      mediaOffsetMs = 0;
      mediaSeekRevision = 0;
      playbackEpoch += 1;
      break;
    }
    case "CONTROL_SECONDARY_STAGE": {
      if (typeof command.resourcePath !== "string" ||
        (command.action !== "SELECT" && command.action !== "PLAY" && command.action !== "PAUSE" && command.action !== "BLACK")) invalid(snapshot, command);
      if ((command.action === "PLAY" || command.action === "PAUSE") && !command.resourcePath) invalid(snapshot, command);
      const status = { SELECT: "READY", PLAY: "PLAYING", PAUSE: "PAUSED", BLACK: "BLACK" } as const;
      const reset = secondaryStage?.resourcePath !== command.resourcePath || command.action === "SELECT";
      secondaryStage = { resourcePath: command.resourcePath, status: status[command.action], playbackEpoch: (secondaryStage?.playbackEpoch ?? 0) + (reset ? 1 : 0) };
      nextStatus = previousStatus;
      eventType = "SECONDARY_STAGE_CHANGED";
      break;
    }
    case "PREPARE_NEXT": {
      if (previousStatus === "IDLE") invalid(snapshot, command);
      currentProgramIndex += 1;
      assertProgramIndex(snapshot, currentProgramIndex);
      nextStatus = "READY";
      eventType = "PROGRAM_JUMPED";
      mediaOffsetMs = 0;
      mediaSeekRevision = 0;
      playbackEpoch += 1;
      elapsedMs = 0;
      activeSince = null;
      break;
    }
  }

  const revision = snapshot.revision + 1;
  const program = assertProgramIndex(snapshot, currentProgramIndex);
  if (playbackEpoch !== (snapshot.state.playbackEpoch ?? 0)) timelinePositionMs = 0;
  if (program.timeline && previousStatus === "PLAYING" && (command.type === "PAUSE_PROGRAM" || command.type === "END_PROGRAM")) {
    const observed = context.observedTimelinePositionMs;
    if (observed !== undefined && Number.isFinite(observed)) {
      timelinePositionMs = Math.min(timelineEnd(program.timeline), Math.max(0, Math.round(observed)));
    }
    mediaSeekRevision += 1;
  }
  const event: RuntimeEvent = {
    id: context.eventId ?? `${snapshot.runtimeId}:${revision}`,
    runtimeId: snapshot.runtimeId,
    revision,
    type: eventType,
    occurredAt: context.now,
    actor: "OPERATOR",
    programId: program.id,
    previousStatus,
    nextStatus,
    ...(program.timeline ? { timelinePositionMs } : {}),
    ...(eventType === "SECONDARY_STAGE_CHANGED" && secondaryStage ? { secondaryStage } : {})
  };
  const nextSnapshot: RuntimeSnapshot = {
    ...snapshot,
    revision,
    state: {
      ...snapshot.state,
      status: "ACTIVE",
      programStatus: nextStatus,
      currentProgramIndex,
      elapsedMs,
      activeSince,
      pauseScreen,
      mediaOffsetMs,
      mediaSeekRevision,
      playbackEpoch,
      ...(program.timeline || snapshot.state.timelinePositionMs !== undefined ? { timelinePositionMs } : {}),
      ...(secondaryStage ? { secondaryStage } : {})
    }
  };

  return { event, snapshot: nextSnapshot };
}

export function getCurrentProgram(snapshot: RuntimeSnapshot): RuntimeProgram {
  return assertProgramIndex(snapshot, snapshot.state.currentProgramIndex);
}

export function isStageImage(path: string): boolean {
  return /\.(png|jpe?g|webp|gif)$/i.test(path);
}

/** A null result keeps the normal stage content. An empty path requests a black screen. */
export function getProgramPhaseImage(program: RuntimeProgram, status: ProgramStatus, coverImagePath = ""): string | null {
  const behavior = status === "READY" ? program.preStartBehavior : status === "ENDED" ? program.postEndBehavior : null;
  if (behavior === "SHOW_COVER") return coverImagePath;
  if (behavior === "IMAGE") return (status === "READY" ? program.preStartImagePath : program.postEndImagePath) ?? "";
  return null;
}

export function isProgramVideo(path: string): boolean {
  return /\.(mp4|webm|mov|m4v)$/i.test(path);
}

export function getRuntimeMediaPositionMs(snapshot: RuntimeSnapshot, nowMs = Date.now()): number {
  return Math.max(0, getRuntimeElapsedMs(snapshot, nowMs) + (snapshot.state.mediaOffsetMs ?? 0));
}

export function getNextProgram(snapshot: RuntimeSnapshot): RuntimeProgram | null {
  return snapshot.programs[snapshot.state.currentProgramIndex + 1] ?? null;
}

export function getRuntimeElapsedMs(snapshot: RuntimeSnapshot, nowMs = Date.now()): number {
  const activeSince = snapshot.state.activeSince;
  if (snapshot.state.programStatus !== "PLAYING" || !activeSince) return snapshot.state.elapsedMs;
  const startedAt = Date.parse(activeSince);
  if (!Number.isFinite(startedAt)) return snapshot.state.elapsedMs;
  return Math.max(snapshot.state.elapsedMs, snapshot.state.elapsedMs + Math.max(0, nowMs - startedAt));
}

export function createRuntimeSnapshot(input: RuntimeProjectInput, runtimeId = `runtime-${input.projectId}`): RuntimeSnapshot {
  if (input.programs.length === 0) throw new Error("Cannot create a Runtime without Programs.");
  return {
    runtimeId,
    showName: input.showName,
    ...(input.coverImagePath ? { coverImagePath: input.coverImagePath } : {}),
    mode: "REHEARSAL",
    configurationRevision: input.configurationRevision,
    revision: 0,
    programs: input.programs,
    state: {
      status: "ACTIVE",
      programStatus: "READY",
      currentProgramIndex: 0,
      elapsedMs: 0,
      activeSince: null
    }
  };
}
