import { contextBridge, ipcRenderer } from "electron";
import type { BarrageCommand, BarrageSnapshot, RuntimeCommand, RuntimeSnapshot } from "@showos/domain";
import type { InstructionRecord, ProjectConfig, ResourceRecord, RoleRecord } from "@showos/project-store";
import type { RelayConnectionInfo } from "../main/relay-client.js";
import {
  DESKTOP_CHANNELS,
  type RuntimeCommandResult,
  type ShowOSDesktopApi
} from "../shared/desktop-api.js";

const api: ShowOSDesktopApi = {
  getProjectConfig: () => ipcRenderer.invoke(DESKTOP_CHANNELS.getProjectConfig) as Promise<ProjectConfig>,
  openProject: () => ipcRenderer.invoke(DESKTOP_CHANNELS.openProject) as Promise<ProjectConfig | null>,
  createProject: () => ipcRenderer.invoke(DESKTOP_CHANNELS.createProject) as Promise<ProjectConfig | null>,
  saveProject: () => ipcRenderer.invoke(DESKTOP_CHANNELS.saveProject) as Promise<ProjectConfig>,
  saveProjectAs: () => ipcRenderer.invoke(DESKTOP_CHANNELS.saveProjectAs) as Promise<ProjectConfig | null>,
  saveProjectPrograms: (programs) => ipcRenderer.invoke(DESKTOP_CHANNELS.saveProjectPrograms, programs) as Promise<ProjectConfig>,
  saveProjectRoles: (roles: readonly RoleRecord[]) => ipcRenderer.invoke(DESKTOP_CHANNELS.saveProjectRoles, roles) as Promise<ProjectConfig>,
  saveProjectInstructions: (instructions: readonly InstructionRecord[]) => ipcRenderer.invoke(DESKTOP_CHANNELS.saveProjectInstructions, instructions) as Promise<ProjectConfig>,
  saveBarrageConfig: (config) => ipcRenderer.invoke(DESKTOP_CHANNELS.saveBarrageConfig, config) as Promise<ProjectConfig>,
  saveTerminalAccessConfig: (config) => ipcRenderer.invoke(DESKTOP_CHANNELS.saveTerminalAccessConfig, config) as Promise<ProjectConfig>,
  getResourceUrl: (relativePath) => ipcRenderer.invoke(DESKTOP_CHANNELS.getResourceUrl, relativePath) as Promise<string | null>,
  scanResources: () => ipcRenderer.invoke(DESKTOP_CHANNELS.scanResources) as Promise<readonly ResourceRecord[]>,
  importResource: () => ipcRenderer.invoke(DESKTOP_CHANNELS.importResource) as Promise<ResourceRecord | null>,
  openResourcesDirectory: () => ipcRenderer.invoke(DESKTOP_CHANNELS.openResourcesDirectory) as Promise<string>,
  getTerminalInfo: () => ipcRenderer.invoke(DESKTOP_CHANNELS.getTerminalInfo),
  copyText: (text) => ipcRenderer.invoke(DESKTOP_CHANNELS.copyText, text),
  getRuntimeSnapshot: () => ipcRenderer.invoke(DESKTOP_CHANNELS.getRuntimeSnapshot),
  dispatchRuntimeCommand: (command: RuntimeCommand): Promise<RuntimeCommandResult> =>
    ipcRenderer.invoke(DESKTOP_CHANNELS.dispatchRuntimeCommand, command),
  syncRuntimeConfiguration: () => ipcRenderer.invoke(DESKTOP_CHANNELS.syncRuntimeConfiguration),
  getBarrageInfo: () => ipcRenderer.invoke(DESKTOP_CHANNELS.getBarrageInfo),
  getBarrageSnapshot: () => ipcRenderer.invoke(DESKTOP_CHANNELS.getBarrageSnapshot) as Promise<BarrageSnapshot>,
  dispatchBarrageCommand: (command: BarrageCommand) => ipcRenderer.invoke(DESKTOP_CHANNELS.dispatchBarrageCommand, command) as Promise<BarrageSnapshot>,
  getRelayInfo: () => ipcRenderer.invoke(DESKTOP_CHANNELS.getRelayInfo) as Promise<RelayConnectionInfo>,
  openRuntimeWindow: () => ipcRenderer.invoke(DESKTOP_CHANNELS.openRuntimeWindow),
  openOutputWindow: (target) => ipcRenderer.invoke(DESKTOP_CHANNELS.openOutputWindow, target),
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
