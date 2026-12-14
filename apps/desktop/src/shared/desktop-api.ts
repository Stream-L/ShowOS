import type { BarrageCommand, BarrageSnapshot, RuntimeCommand, RuntimeEvent, RuntimeSnapshot } from "@showos/domain";
import type { InstructionRecord, ProjectConfig, ResourceRecord, RoleRecord } from "@showos/project-store";
import type { TerminalServerInfo } from "../main/terminal-server.js";
import type { RelayConnectionInfo } from "../main/relay-client.js";

export const DESKTOP_CHANNELS = {
  getRuntimeSnapshot: "runtime:get-snapshot",
  dispatchRuntimeCommand: "runtime:dispatch-command",
  syncRuntimeConfiguration: "runtime:sync-configuration",
  getBarrageInfo: "barrage:get-info",
  getBarrageSnapshot: "barrage:get-snapshot",
  dispatchBarrageCommand: "barrage:dispatch-command",
  barrageSnapshotChanged: "barrage:snapshot-changed",
  getRelayInfo: "relay:get-info",
  relayStatusChanged: "relay:status-changed",
  runtimeSnapshotChanged: "runtime:snapshot-changed",
  openRuntimeWindow: "window:open-runtime",
  openOutputWindow: "window:open-output",
  getProjectConfig: "project:get-config",
  openProject: "project:open",
  createProject: "project:create",
  saveProject: "project:save",
  saveProjectAs: "project:save-as",
  saveProjectPrograms: "project:save-programs",
  saveProjectRoles: "project:save-roles",
  saveProjectInstructions: "project:save-instructions",
  saveBarrageConfig: "project:save-barrage-config",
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

export interface ShowOSDesktopApi {
  getProjectConfig(): Promise<ProjectConfig>;
  openProject(): Promise<ProjectConfig | null>;
  createProject(): Promise<ProjectConfig | null>;
  saveProject(): Promise<ProjectConfig>;
  saveProjectAs(): Promise<ProjectConfig | null>;
  saveProjectPrograms(programs: readonly RuntimeSnapshot["programs"][number][]): Promise<ProjectConfig>;
  saveProjectRoles(roles: readonly RoleRecord[]): Promise<ProjectConfig>;
  saveProjectInstructions(instructions: readonly InstructionRecord[]): Promise<ProjectConfig>;
  saveBarrageConfig(config: ProjectConfig["barrageConfig"]): Promise<ProjectConfig>;
  saveTerminalAccessConfig(config: ProjectConfig["terminalAccessConfig"]): Promise<ProjectConfig>;
  getResourceUrl(relativePath: string): Promise<string | null>;
  scanResources(): Promise<readonly ResourceRecord[]>;
  importResource(): Promise<ResourceRecord | null>;
  openResourcesDirectory(): Promise<string>;
  getTerminalInfo(): Promise<TerminalServerInfo | null>;
  copyText(text: string): Promise<void>;
  getRuntimeSnapshot(): Promise<RuntimeSnapshot>;
  dispatchRuntimeCommand(command: RuntimeCommand): Promise<RuntimeCommandResult>;
  syncRuntimeConfiguration(): Promise<RuntimeSnapshot>;
  getBarrageInfo(): Promise<import("../main/barrage-server.js").BarrageServerInfo | null>;
  getBarrageSnapshot(): Promise<BarrageSnapshot>;
  dispatchBarrageCommand(command: BarrageCommand): Promise<BarrageSnapshot>;
  onBarrageSnapshotChanged(listener: (snapshot: BarrageSnapshot) => void): () => void;
  getRelayInfo(): Promise<RelayConnectionInfo>;
  onRelayStatusChanged(listener: (info: RelayConnectionInfo) => void): () => void;
  openRuntimeWindow(): Promise<void>;
  openOutputWindow(target: "main" | "secondary"): Promise<void>;
  onRuntimeSnapshotChanged(listener: (snapshot: RuntimeSnapshot) => void): () => void;
}
