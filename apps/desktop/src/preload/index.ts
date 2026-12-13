import { contextBridge, ipcRenderer } from "electron";
import type { BarrageCommand, BarrageSnapshot, RuntimeCommand, RuntimeSnapshot } from "@showos/domain";
import type { InstructionRecord, ProjectConfig, ResourceRecord, RoleRecord } from "@showos/project-store";
import type { RelayConnectionInfo } from "../main/relay-client.js";
import {
  DESKTOP_CHANNELS,
  type BlackoutState,
  type RuntimeCommandResult,
  type StageTarget,
  type TimelineProgressReport,
  type ShowOSDesktopApi
} from "../shared/desktop-api.js";

const api: ShowOSDesktopApi = {
  getProjectConfig: () => ipcRenderer.invoke(DESKTOP_CHANNELS.getProjectConfig) as Promise<ProjectConfig>,
  openProject: () => ipcRenderer.invoke(DESKTOP_CHANNELS.openProject) as Promise<ProjectConfig | null>,
  createProject: () => ipcRenderer.invoke(DESKTOP_CHANNELS.createProject) as Promise<ProjectConfig | null>,
  saveProjectPrograms: (programs) => ipcRenderer.invoke(DESKTOP_CHANNELS.saveProjectPrograms, programs) as Promise<ProjectConfig>,
  saveProjectRoles: (roles: readonly RoleRecord[]) => ipcRenderer.invoke(DESKTOP_CHANNELS.saveProjectRoles, roles) as Promise<ProjectConfig>,
  saveProjectInstructions: (instructions: readonly InstructionRecord[]) => ipcRenderer.invoke(DESKTOP_CHANNELS.saveProjectInstructions, instructions) as Promise<ProjectConfig>,
  saveBarrageConfig: (config) => ipcRenderer.invoke(DESKTOP_CHANNELS.saveBarrageConfig, config) as Promise<ProjectConfig>,
  saveCoverImage: (path) => ipcRenderer.invoke(DESKTOP_CHANNELS.saveCoverImage, path) as Promise<ProjectConfig>,
  saveSecondaryStageConfig: (config) => ipcRenderer.invoke(DESKTOP_CHANNELS.saveSecondaryStageConfig, config) as Promise<ProjectConfig>,
  saveTerminalAccessConfig: (config) => ipcRenderer.invoke(DESKTOP_CHANNELS.saveTerminalAccessConfig, config) as Promise<ProjectConfig>,
  getResourceUrl: (relativePath) => ipcRenderer.invoke(DESKTOP_CHANNELS.getResourceUrl, relativePath) as Promise<string | null>,
  scanResources: () => ipcRenderer.invoke(DESKTOP_CHANNELS.scanResources) as Promise<readonly ResourceRecord[]>,
  importResource: () => ipcRenderer.invoke(DESKTOP_CHANNELS.importResource) as Promise<ResourceRecord | null>,
  openResourcesDirectory: () => ipcRenderer.invoke(DESKTOP_CHANNELS.openResourcesDirectory) as Promise<string>,
  getTerminalInfo: () => ipcRenderer.invoke(DESKTOP_CHANNELS.getTerminalInfo),
  copyText: (text) => ipcRenderer.invoke(DESKTOP_CHANNELS.copyText, text),
  getBlackout: () => ipcRenderer.invoke(DESKTOP_CHANNELS.getBlackout),
  setBlackout: (active) => ipcRenderer.invoke(DESKTOP_CHANNELS.setBlackout, active),
  onBlackoutChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, state: BlackoutState): void => listener(state);
    ipcRenderer.on(DESKTOP_CHANNELS.blackoutChanged, handler);
    return () => ipcRenderer.removeListener(DESKTOP_CHANNELS.blackoutChanged, handler);
  },
  getRuntimeSnapshot: () => ipcRenderer.invoke(DESKTOP_CHANNELS.getRuntimeSnapshot),
  getSecondaryRuntimeSnapshot: () => ipcRenderer.invoke(DESKTOP_CHANNELS.getSecondaryRuntimeSnapshot),
  dispatchRuntimeCommand: (command: RuntimeCommand, target): Promise<RuntimeCommandResult> =>
    ipcRenderer.invoke(DESKTOP_CHANNELS.dispatchRuntimeCommand, command, target),
  syncRuntimeConfiguration: (target) => ipcRenderer.invoke(DESKTOP_CHANNELS.syncRuntimeConfiguration, target),
  getTimelineProgress: (target) => ipcRenderer.invoke(DESKTOP_CHANNELS.getTimelineProgress, target),
  reportTimelineProgress: (target, report) => ipcRenderer.send(DESKTOP_CHANNELS.reportTimelineProgress, target, report),
  onTimelineProgressChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, target: StageTarget, report: TimelineProgressReport | null): void => listener(target, report);
    ipcRenderer.on(DESKTOP_CHANNELS.timelineProgressChanged, handler);
    return () => ipcRenderer.removeListener(DESKTOP_CHANNELS.timelineProgressChanged, handler);
  },
  getBarrageInfo: () => ipcRenderer.invoke(DESKTOP_CHANNELS.getBarrageInfo),
  getBarrageSnapshot: () => ipcRenderer.invoke(DESKTOP_CHANNELS.getBarrageSnapshot) as Promise<BarrageSnapshot>,
  dispatchBarrageCommand: (command: BarrageCommand) => ipcRenderer.invoke(DESKTOP_CHANNELS.dispatchBarrageCommand, command) as Promise<BarrageSnapshot>,
  getRelayInfo: () => ipcRenderer.invoke(DESKTOP_CHANNELS.getRelayInfo) as Promise<RelayConnectionInfo>,
  openRuntimeWindow: () => ipcRenderer.invoke(DESKTOP_CHANNELS.openRuntimeWindow),
  openOutputWindow: (target) => ipcRenderer.invoke(DESKTOP_CHANNELS.openOutputWindow, target),
  openSecondaryEditor: () => ipcRenderer.invoke(DESKTOP_CHANNELS.openSecondaryEditor),
  onShowSecondaryEditor: (listener) => {
    const handler = (): void => listener();
    ipcRenderer.on(DESKTOP_CHANNELS.showSecondaryEditor, handler);
    return () => ipcRenderer.removeListener(DESKTOP_CHANNELS.showSecondaryEditor, handler);
  },
  onSecondaryRuntimeSnapshotChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, snapshot: RuntimeSnapshot | null): void => listener(snapshot);
    ipcRenderer.on(DESKTOP_CHANNELS.secondaryRuntimeSnapshotChanged, handler);
    return () => ipcRenderer.removeListener(DESKTOP_CHANNELS.secondaryRuntimeSnapshotChanged, handler);
  },
  onSecondaryStageConfigChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, config: ProjectConfig["secondaryStageConfig"]): void => listener(config);
    ipcRenderer.on(DESKTOP_CHANNELS.secondaryStageConfigChanged, handler);
    return () => ipcRenderer.removeListener(DESKTOP_CHANNELS.secondaryStageConfigChanged, handler);
  },
  onRuntimeSnapshotChanged: (listener: (snapshot: RuntimeSnapshot) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, snapshot: RuntimeSnapshot): void => listener(snapshot);
    ipcRenderer.on(DESKTOP_CHANNELS.runtimeSnapshotChanged, handler);
    return () => ipcRenderer.removeListener(DESKTOP_CHANNELS.runtimeSnapshotChanged, handler);
  },
  onBarrageSnapshotChanged: (listener: (snapshot: BarrageSnapshot) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, snapshot: BarrageSnapshot): void => listener(snapshot);
    ipcRenderer.on(DESKTOP_CHANNELS.barrageSnapshotChanged, handler);
    return () => ipcRenderer.removeListener(DESKTOP_CHANNELS.barrageSnapshotChanged, handler);
  },
  onRelayStatusChanged: (listener: (info: RelayConnectionInfo) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, info: RelayConnectionInfo): void => listener(info);
    ipcRenderer.on(DESKTOP_CHANNELS.relayStatusChanged, handler);
    return () => ipcRenderer.removeListener(DESKTOP_CHANNELS.relayStatusChanged, handler);
  }
};

contextBridge.exposeInMainWorld("showOS", api);
