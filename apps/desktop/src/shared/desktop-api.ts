import type { BarrageCommand, BarrageSnapshot, RuntimeCommand, RuntimeEvent, RuntimeSnapshot } from "@showos/domain";
import type { InstructionRecord, ProjectConfig, ResourceRecord, RoleRecord } from "@showos/project-store";
import type { TerminalServerInfo } from "../main/terminal-server.js";
import type { RelayConnectionInfo } from "../main/relay-client.js";

export type StageTarget = "main" | "secondary";

export interface TimelineProgressReport {
  readonly runtimeId: string;
  readonly programId: string;
  readonly playbackEpoch: number;
  readonly seekRevision: number;
  readonly positionMs: number;
  readonly status: "PLAYING" | "WAITING" | "MISSING" | "FINISHED";
}

export function matchesTimelineProgress(report: TimelineProgressReport, snapshot: RuntimeSnapshot): boolean {
  return report.runtimeId === snapshot.runtimeId && report.programId === snapshot.programs[snapshot.state.currentProgramIndex]?.id
    && report.playbackEpoch === (snapshot.state.playbackEpoch ?? 0) && report.seekRevision === (snapshot.state.mediaSeekRevision ?? 0);
}

export const DESKTOP_CHANNELS = {
  getRuntimeSnapshot: "runtime:get-snapshot",
  getBlackout: "runtime:get-blackout",
  setBlackout: "runtime:set-blackout",
  blackoutChanged: "runtime:blackout-changed",
  getSecondaryRuntimeSnapshot: "runtime:get-secondary-snapshot",
  dispatchRuntimeCommand: "runtime:dispatch-command",
  syncRuntimeConfiguration: "runtime:sync-configuration",
  getTimelineProgress: "runtime:get-timeline-progress",
  reportTimelineProgress: "runtime:report-timeline-progress",
  timelineProgressChanged: "runtime:timeline-progress-changed",
  getBarrageInfo: "barrage:get-info",
  getBarrageSnapshot: "barrage:get-snapshot",
  dispatchBarrageCommand: "barrage:dispatch-command",
  barrageSnapshotChanged: "barrage:snapshot-changed",
  getRelayInfo: "relay:get-info",
  relayStatusChanged: "relay:status-changed",
  runtimeSnapshotChanged: "runtime:snapshot-changed",
  secondaryRuntimeSnapshotChanged: "runtime:secondary-snapshot-changed",
  openSecondaryEditor: "window:open-secondary-editor",
  showSecondaryEditor: "window:show-secondary-editor",
  openRuntimeWindow: "window:open-runtime",
  openOutputWindow: "window:open-output",
  getProjectConfig: "project:get-config",
  openProject: "project:open",
  createProject: "project:create",
  saveProjectPrograms: "project:save-programs",
  saveProjectRoles: "project:save-roles",
  saveProjectInstructions: "project:save-instructions",
  saveBarrageConfig: "project:save-barrage-config",
  saveSecondaryStageConfig: "project:save-secondary-stage-config",
  saveCoverImage: "project:save-cover-image",
  secondaryStageConfigChanged: "project:secondary-stage-config-changed",
  saveTerminalAccessConfig: "project:save-terminal-access-config",
  getResourceUrl: "project:get-resource-url",
  scanResources: "project:scan-resources",
  importResource: "project:import-resource",
  openResourcesDirectory: "project:open-resources-directory",
  getTerminalInfo: "terminal:get-info",
  copyText: "system:copy-text"
} as const;

export interface RuntimeCommandResult {
  readonly event: RuntimeEvent;
  readonly snapshot: RuntimeSnapshot;
}

export interface BlackoutState {
  readonly active: boolean;
  readonly outputs: Readonly<Record<StageTarget, boolean>>;
}

export const INITIAL_BLACKOUT: BlackoutState = { active: false, outputs: { main: false, secondary: false } };

export function restoreBlackoutOutput(state: BlackoutState, target: StageTarget, linked: boolean): BlackoutState {
  const restoreLinked = target === "main" && linked;
  if (!state.outputs[target] && !(restoreLinked && state.outputs.secondary)) return state;
  return {
    ...state,
    outputs: { ...state.outputs, [target]: false, ...(restoreLinked ? { secondary: false } : {}) }
  };
}

export interface ShowOSDesktopApi {
  getProjectConfig(): Promise<ProjectConfig>;
  openProject(): Promise<ProjectConfig | null>;
  createProject(): Promise<ProjectConfig | null>;
  saveProjectPrograms(programs: readonly RuntimeSnapshot["programs"][number][]): Promise<ProjectConfig>;
  saveProjectRoles(roles: readonly RoleRecord[]): Promise<ProjectConfig>;
  saveProjectInstructions(instructions: readonly InstructionRecord[]): Promise<ProjectConfig>;
  saveBarrageConfig(config: ProjectConfig["barrageConfig"]): Promise<ProjectConfig>;
  saveSecondaryStageConfig(config: ProjectConfig["secondaryStageConfig"]): Promise<ProjectConfig>;
  saveCoverImage(path: string): Promise<ProjectConfig>;
  onSecondaryStageConfigChanged(listener: (config: ProjectConfig["secondaryStageConfig"]) => void): () => void;
  saveTerminalAccessConfig(config: ProjectConfig["terminalAccessConfig"]): Promise<ProjectConfig>;
  getResourceUrl(relativePath: string): Promise<string | null>;
  scanResources(): Promise<readonly ResourceRecord[]>;
  importResource(): Promise<ResourceRecord | null>;
  openResourcesDirectory(): Promise<string>;
  getTerminalInfo(): Promise<TerminalServerInfo | null>;
  copyText(text: string): Promise<void>;
  getRuntimeSnapshot(): Promise<RuntimeSnapshot>;
  getBlackout(): Promise<BlackoutState>;
  setBlackout(active: boolean): Promise<BlackoutState>;
  onBlackoutChanged(listener: (state: BlackoutState) => void): () => void;
  getSecondaryRuntimeSnapshot(): Promise<RuntimeSnapshot | null>;
  dispatchRuntimeCommand(command: RuntimeCommand, target?: StageTarget): Promise<RuntimeCommandResult>;
  syncRuntimeConfiguration(target?: StageTarget): Promise<RuntimeSnapshot>;
  getTimelineProgress(target: StageTarget): Promise<TimelineProgressReport | null>;
  reportTimelineProgress(target: StageTarget, report: TimelineProgressReport): void;
  onTimelineProgressChanged(listener: (target: StageTarget, report: TimelineProgressReport | null) => void): () => void;
  getBarrageInfo(): Promise<import("../main/barrage-server.js").BarrageServerInfo | null>;
  getBarrageSnapshot(): Promise<BarrageSnapshot>;
  dispatchBarrageCommand(command: BarrageCommand): Promise<BarrageSnapshot>;
  onBarrageSnapshotChanged(listener: (snapshot: BarrageSnapshot) => void): () => void;
  getRelayInfo(): Promise<RelayConnectionInfo>;
  onRelayStatusChanged(listener: (info: RelayConnectionInfo) => void): () => void;
  openRuntimeWindow(): Promise<void>;
  openOutputWindow(target: StageTarget): Promise<void>;
  openSecondaryEditor(): Promise<void>;
  onShowSecondaryEditor(listener: () => void): () => void;
  onSecondaryRuntimeSnapshotChanged(listener: (snapshot: RuntimeSnapshot | null) => void): () => void;
  onRuntimeSnapshotChanged(listener: (snapshot: RuntimeSnapshot) => void): () => void;
}
