export const PROGRAM_STATUSES = ["IDLE", "READY", "PLAYING", "PAUSED", "ENDED"] as const;
export type ProgramStatus = (typeof PROGRAM_STATUSES)[number];

export type RuntimeMode = "REHEARSAL" | "FORMAL";
export type RuntimeStatus = "CREATED" | "ACTIVE" | "COMPLETED" | "ABORTED";
export type ProgramRunMode = "MANUAL" | "MEDIA_DRIVEN";
export type StartPolicy = "MANUAL" | "AUTO_ON_READY";
export type PreStartBehavior = "BLACK" | "HOLD_PREVIOUS" | "POSTER";
export type PostEndBehavior = "BLACK" | "HOLD_LAST_FRAME" | "KEEP_CONTENT";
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
  readonly mainStageLabel: string;
  readonly secondaryStageLabel: string;
  readonly secondaryStageKind: "VIDEO" | "IMAGE" | "TEXT" | "AUDIO_COMPOSITION" | "HTML_WIDGET";
}

export interface RuntimeState {
  readonly status: RuntimeStatus;
  readonly programStatus: ProgramStatus;
  readonly currentProgramIndex: number;
  readonly elapsedMs: number;
  readonly activeSince: string | null;
}

export interface RuntimeSnapshot {
  readonly runtimeId: string;
  readonly showName: string;
  readonly mode: RuntimeMode;
  readonly configurationRevision: number;
  readonly revision: number;
  readonly programs: readonly RuntimeProgram[];
  readonly state: RuntimeState;
}

export interface RuntimeProjectInput {
  readonly projectId: string;
  readonly showName: string;
  readonly configurationRevision: number;
  readonly programs: readonly RuntimeProgram[];
}

export type RuntimeEventType =
  | "PROGRAM_PREPARED"
  | "PROGRAM_STARTED"
  | "PROGRAM_PAUSED"
  | "PROGRAM_RESUMED"
  | "PROGRAM_ENDED"
  | "PROGRAM_JUMPED";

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
}

export type RuntimeCommand =
  | { readonly type: "PREPARE_PROGRAM"; readonly programIndex: number }
  | { readonly type: "START_PROGRAM" }
  | { readonly type: "PAUSE_PROGRAM" }
  | { readonly type: "RESUME_PROGRAM" }
  | { readonly type: "END_PROGRAM" }
  | { readonly type: "PREPARE_NEXT" };

export interface TransitionContext {
  readonly now: string;
  readonly eventId?: string;
}

export interface RuntimeTransition {
  readonly event: RuntimeEvent;
  readonly snapshot: RuntimeSnapshot;
}

export function getProgramEstimatedDurationMs(program: RuntimeProgram): number {
  return program.expectedDurationMs ?? DEFAULT_PROGRAM_ESTIMATE_MS;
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

  switch (command.type) {
    case "PREPARE_PROGRAM": {
      if (previousStatus !== "IDLE" && previousStatus !== "ENDED") invalid(snapshot, command);
      currentProgramIndex = command.programIndex;
      assertProgramIndex(snapshot, currentProgramIndex);
      nextStatus = "READY";
      eventType = "PROGRAM_PREPARED";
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
    case "END_PROGRAM": {
      if (previousStatus !== "PLAYING" && previousStatus !== "PAUSED") invalid(snapshot, command);
      nextStatus = "ENDED";
      eventType = "PROGRAM_ENDED";
      elapsedMs = getRuntimeElapsedMs(snapshot, Date.parse(context.now));
      activeSince = null;
      break;
    }
    case "PREPARE_NEXT": {
      if (previousStatus === "IDLE") invalid(snapshot, command);
      currentProgramIndex += 1;
      assertProgramIndex(snapshot, currentProgramIndex);
      nextStatus = "READY";
      eventType = "PROGRAM_JUMPED";
      elapsedMs = 0;
      activeSince = null;
      break;
    }
  }

  const revision = snapshot.revision + 1;
  const program = assertProgramIndex(snapshot, currentProgramIndex);
  const event: RuntimeEvent = {
    id: context.eventId ?? `${snapshot.runtimeId}:${revision}`,
    runtimeId: snapshot.runtimeId,
    revision,
    type: eventType,
    occurredAt: context.now,
    actor: "OPERATOR",
    programId: program.id,
    previousStatus,
    nextStatus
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
      activeSince
    }
  };

  return { event, snapshot: nextSnapshot };
}

export function getCurrentProgram(snapshot: RuntimeSnapshot): RuntimeProgram {
  return assertProgramIndex(snapshot, snapshot.state.currentProgramIndex);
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
