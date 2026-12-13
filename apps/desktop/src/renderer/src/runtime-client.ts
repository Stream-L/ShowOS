import {
  createRuntimeSnapshot,
  createProgramDraft,
  DEFAULT_BARRAGE_CONFIG,
  transitionRuntime,
  type BarrageCommand,
  type BarrageSnapshot,
  type RuntimeCommand,
  type RuntimeSnapshot
} from "@showos/domain";
import type { InstructionRecord, ProjectConfig, RoleRecord } from "@showos/project-store";
import type { TerminalServerInfo } from "../../main/terminal-server";
import type { RelayConnectionInfo } from "../../main/relay-client";
import type { ResourceRecord } from "@showos/project-store";

import { INITIAL_BLACKOUT, restoreBlackoutOutput, type BlackoutState, type StageTarget } from "../../shared/desktop-api";

const browserProgram = createProgramDraft("browser-program");
let browserSnapshot = createRuntimeSnapshot({ projectId: "browser", showName: "未命名演出", configurationRevision: 1, programs: [browserProgram] });
let browserProject: ProjectConfig = {
  manifest: { format: "showos-project", formatVersion: 1, projectId: "browser-demo", name: browserSnapshot.showName, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
  projectPath: "浏览器检查模式",
  description: "",
  coverImagePath: "",
  configurationRevision: browserSnapshot.configurationRevision,
  programs: browserSnapshot.programs,
  roles: [],
  instructions: [],
  barrageConfig: DEFAULT_BARRAGE_CONFIG,
  terminalAccessConfig: { mode: "RANDOM", fixedJoinCode: null },
  secondaryStageConfig: { unlocked: false, programs: [createProgramDraft("secondary-default", "未命名副屏节目")], configurationRevision: 1 }
};
const browserSecondaryListeners = new Set<(config: ProjectConfig["secondaryStageConfig"]) => void>();
const browserListeners = new Set<(snapshot: RuntimeSnapshot) => void>();
const browserSecondaryRuntimeListeners = new Set<(snapshot: RuntimeSnapshot | null) => void>();
let browserSecondarySnapshot: RuntimeSnapshot | null = null;
const browserBarrageListeners = new Set<(snapshot: BarrageSnapshot) => void>();
const browserBlackoutListeners = new Set<(state: BlackoutState) => void>();
let browserBlackout = INITIAL_BLACKOUT;
const browserRelayListeners = new Set<(info: RelayConnectionInfo) => void>();
const browserRelayInfo: RelayConnectionInfo = { configured: false, status: "DISABLED", baseUrl: null, channelId: null, error: null };
let browserBarrageSnapshot: BarrageSnapshot = { revision: 0, displayEnabled: false, generation: 0, config: DEFAULT_BARRAGE_CONFIG, messages: [] };

export async function getRuntimeSnapshot(): Promise<RuntimeSnapshot> {
  return window.showOS?.getRuntimeSnapshot() ?? browserSnapshot;
}

export async function getSecondaryRuntimeSnapshot(): Promise<RuntimeSnapshot | null> {
  return window.showOS ? window.showOS.getSecondaryRuntimeSnapshot() : getBrowserSecondarySnapshot();
}

function getBrowserSecondarySnapshot(): RuntimeSnapshot | null {
  if (!browserProject.secondaryStageConfig.unlocked) return null;
  return browserSecondarySnapshot ??= createBrowserRuntime("secondary");
}

export async function getProjectConfig(): Promise<ProjectConfig> {
  return window.showOS?.getProjectConfig() ?? browserProject;
}

export async function openProject(): Promise<ProjectConfig | null> {
  return window.showOS?.openProject() ?? null;
}

export async function createProject(): Promise<ProjectConfig | null> {
  return window.showOS?.createProject() ?? null;
}

export async function saveProjectPrograms(programs: readonly RuntimeSnapshot["programs"][number][]): Promise<ProjectConfig> {
  if (window.showOS) return window.showOS.saveProjectPrograms(programs);
  browserProject = { ...browserProject, configurationRevision: browserProject.configurationRevision + 1, programs: [...programs], manifest: { ...browserProject.manifest, updatedAt: new Date().toISOString() } };
  return browserProject;
}

export async function saveProjectRoles(roles: readonly RoleRecord[]): Promise<ProjectConfig> {
  if (window.showOS) return window.showOS.saveProjectRoles(roles);
  browserProject = { ...browserProject, configurationRevision: browserProject.configurationRevision + 1, roles: [...roles] };
  return browserProject;
}

export async function saveProjectInstructions(instructions: readonly InstructionRecord[]): Promise<ProjectConfig> {
  if (window.showOS) return window.showOS.saveProjectInstructions(instructions);
  browserProject = { ...browserProject, configurationRevision: browserProject.configurationRevision + 1, instructions: [...instructions] };
  return browserProject;
}

export async function saveBarrageConfig(config: ProjectConfig["barrageConfig"]): Promise<ProjectConfig> {
  if (window.showOS) return window.showOS.saveBarrageConfig(config);
  browserProject = { ...browserProject, configurationRevision: browserProject.configurationRevision + 1, barrageConfig: config };
  browserBarrageSnapshot = { ...browserBarrageSnapshot, revision: browserBarrageSnapshot.revision + 1, config };
  for (const listener of browserBarrageListeners) listener(browserBarrageSnapshot);
  return browserProject;
}

export async function saveCoverImage(path: string): Promise<ProjectConfig> {
  if (window.showOS) return window.showOS.saveCoverImage(path);
  if (path === browserProject.coverImagePath) return browserProject;
  const previous = browserProject.secondaryStageConfig;
  const secondaryStageConfig = { ...previous, configurationRevision: previous.configurationRevision + 1 };
  browserProject = {
    ...browserProject,
    coverImagePath: path,
    configurationRevision: browserProject.configurationRevision + 1,
    secondaryStageConfig
  };
  for (const listener of browserSecondaryListeners) listener(secondaryStageConfig);
  return browserProject;
}

export async function saveSecondaryStageConfig(config: ProjectConfig["secondaryStageConfig"]): Promise<ProjectConfig> {
  if (window.showOS) return window.showOS.saveSecondaryStageConfig(config);
  const previous = browserProject.secondaryStageConfig;
  const stage = {
    ...config,
    configurationRevision: previous.configurationRevision + (JSON.stringify(previous.programs) === JSON.stringify(config.programs) ? 0 : 1)
  };
  if (!stage.unlocked && browserSecondarySnapshot?.state.programStatus === "PLAYING") {
    browserSecondarySnapshot = transitionRuntime(browserSecondarySnapshot, { type: "PAUSE_PROGRAM" }, { now: new Date().toISOString() }).snapshot;
  }
  browserProject = { ...browserProject, secondaryStageConfig: stage };
  for (const listener of browserSecondaryListeners) listener(stage);
  const snapshot = getBrowserSecondarySnapshot();
  for (const listener of browserSecondaryRuntimeListeners) listener(snapshot);
  return browserProject;
}

export function subscribeSecondaryStageConfig(listener: (config: ProjectConfig["secondaryStageConfig"]) => void): () => void {
  if (window.showOS) return window.showOS.onSecondaryStageConfigChanged(listener);
  browserSecondaryListeners.add(listener);
  return () => browserSecondaryListeners.delete(listener);
}

export async function saveTerminalAccessConfig(config: ProjectConfig["terminalAccessConfig"]): Promise<ProjectConfig> {
  if (window.showOS) return window.showOS.saveTerminalAccessConfig(config);
  browserProject = { ...browserProject, configurationRevision: browserProject.configurationRevision + 1, terminalAccessConfig: config };
  return browserProject;
}

export async function readMediaDurationMs(relativePath: string, kind: ResourceRecord["kind"]): Promise<number> {
  if (kind !== "VIDEO" && kind !== "AUDIO") throw new Error("只有视频或音频可以提供媒体驱动时长。");
  const url = await getResourceUrl(relativePath);
  if (!url) throw new Error("无法读取主媒体资源。");
  return await new Promise<number>((resolve, reject) => {
    const media = document.createElement(kind === "VIDEO" ? "video" : "audio");
    const cleanup = (): void => { media.removeAttribute("src"); media.load(); };
    media.preload = "metadata";
    media.onloadedmetadata = () => {
      const duration = media.duration;
      cleanup();
      if (!Number.isFinite(duration) || duration <= 0) reject(new Error("媒体文件没有可用的时长信息。"));
      else resolve(Math.round(duration * 1000));
    };
    media.onerror = () => { cleanup(); reject(new Error("无法解析媒体时长，请检查文件格式。")); };
    media.src = url;
  });
}

export async function getResourceUrl(relativePath: string): Promise<string | null> {
  return window.showOS?.getResourceUrl(relativePath) ?? null;
}

export async function getTerminalInfo(): Promise<TerminalServerInfo | null> {
  return window.showOS?.getTerminalInfo() ?? null;
}

export async function copyText(text: string): Promise<void> {
  if (window.showOS) {
    await window.showOS.copyText(text);
    return;
  }
  await navigator.clipboard.writeText(text);
}

export async function getBarrageInfo(): Promise<import("../../main/barrage-server").BarrageServerInfo | null> {
  return window.showOS?.getBarrageInfo() ?? null;
}

export async function getBarrageSnapshot(): Promise<BarrageSnapshot> {
  return window.showOS?.getBarrageSnapshot() ?? browserBarrageSnapshot;
}

export async function getRelayInfo(): Promise<RelayConnectionInfo> {
  return window.showOS?.getRelayInfo() ?? browserRelayInfo;
}

export async function dispatchBarrageCommand(command: BarrageCommand): Promise<BarrageSnapshot> {
  if (window.showOS) return window.showOS.dispatchBarrageCommand(command);
  if (browserBlackout.active && command.type === "SHOW") throw new Error("请先解除保险黑屏。");
  const revision = browserBarrageSnapshot.revision + 1;
  if (command.type === "SHOW") browserBarrageSnapshot = { ...browserBarrageSnapshot, revision, displayEnabled: true, generation: browserBarrageSnapshot.generation + 1, messages: [] };
  else if (command.type === "HIDE") browserBarrageSnapshot = { ...browserBarrageSnapshot, revision, displayEnabled: false, generation: browserBarrageSnapshot.generation + 1, messages: [] };
  else if (command.type === "CLEAR") browserBarrageSnapshot = { ...browserBarrageSnapshot, revision, generation: browserBarrageSnapshot.generation + 1, messages: [] };
  else browserBarrageSnapshot = { ...browserBarrageSnapshot, revision, config: { ...browserBarrageSnapshot.config, fontSizePx: command.fontSizePx, opacity: command.opacity, speedSeconds: command.speedSeconds } };
  for (const listener of browserBarrageListeners) listener(browserBarrageSnapshot);
  return browserBarrageSnapshot;
}

export async function scanResources(): Promise<readonly ResourceRecord[]> {
  return window.showOS?.scanResources() ?? [];
}

export async function importResource(): Promise<ResourceRecord | null> {
  return window.showOS?.importResource() ?? null;
}

export async function openResourcesDirectory(): Promise<string> {
  return window.showOS?.openResourcesDirectory() ?? "桌面桥接不可用";
}

function createBrowserRuntime(target: StageTarget): RuntimeSnapshot {
  const stage = target === "main" ? browserProject : browserProject.secondaryStageConfig;
  return createRuntimeSnapshot({
    projectId: browserProject.manifest.projectId,
    showName: browserProject.manifest.name,
    coverImagePath: browserProject.coverImagePath,
    configurationRevision: stage.configurationRevision,
    programs: stage.programs
  }, `runtime-${target}-${browserProject.manifest.projectId}-${crypto.randomUUID()}`);
}

function updateBrowserRuntime(target: StageTarget, snapshot: RuntimeSnapshot): RuntimeSnapshot {
  if (target === "main") {
    browserSnapshot = snapshot;
    for (const listener of browserListeners) listener(snapshot);
  } else {
    browserSecondarySnapshot = snapshot;
    for (const listener of browserSecondaryRuntimeListeners) listener(snapshot);
  }
  return snapshot;
}

function publishBrowserBlackout(state: BlackoutState): void {
  browserBlackout = state;
  for (const listener of browserBlackoutListeners) listener(state);
}

export async function getBlackout(): Promise<BlackoutState> {
  return window.showOS?.getBlackout() ?? browserBlackout;
}

export async function setBlackout(active: boolean): Promise<BlackoutState> {
  if (window.showOS) return window.showOS.setBlackout(active);
  if (active && !browserBlackout.active) {
    publishBrowserBlackout({ active: true, outputs: { main: true, secondary: true } });
    await dispatchBarrageCommand({ type: "HIDE" });
    for (const target of ["main", "secondary"] as const) {
      const snapshot = target === "main" ? browserSnapshot : getBrowserSecondarySnapshot();
      if (snapshot?.state.programStatus === "PLAYING") await dispatchRuntimeCommand({ type: "PAUSE_PROGRAM" }, target);
    }
  } else if (!active && browserBlackout.active) {
    publishBrowserBlackout({ ...browserBlackout, active: false });
  }
  return browserBlackout;
}

export function subscribeBlackout(listener: (state: BlackoutState) => void): () => void {
  if (window.showOS) return window.showOS.onBlackoutChanged(listener);
  browserBlackoutListeners.add(listener);
  return () => browserBlackoutListeners.delete(listener);
}

export async function dispatchRuntimeCommand(command: RuntimeCommand, target: StageTarget = "main"): Promise<RuntimeSnapshot> {
  if (window.showOS) return (await window.showOS.dispatchRuntimeCommand(command, target)).snapshot;
  const snapshot = target === "main" ? browserSnapshot : getBrowserSecondarySnapshot();
  if (!snapshot) throw new Error("请先在节目流程解锁副屏。");
  const startsPlayback = command.type === "START_PROGRAM" || command.type === "RESUME_PROGRAM";
  if (browserBlackout.active && startsPlayback) throw new Error("请先解除保险黑屏。");
  const transition = transitionRuntime(snapshot, command, { now: new Date().toISOString() });
  updateBrowserRuntime(target, transition.snapshot);
  if (startsPlayback) {
    const next = restoreBlackoutOutput(browserBlackout, target, !browserProject.secondaryStageConfig.unlocked);
    if (next !== browserBlackout) publishBrowserBlackout(next);
  }
  return transition.snapshot;
}

export async function syncRuntimeConfiguration(target: StageTarget = "main"): Promise<RuntimeSnapshot> {
  if (window.showOS) return window.showOS.syncRuntimeConfiguration(target);
  const snapshot = target === "main" ? browserSnapshot : getBrowserSecondarySnapshot();
  const revision = target === "main" ? browserProject.configurationRevision : browserProject.secondaryStageConfig.configurationRevision;
  if (!snapshot) throw new Error("请先在节目流程解锁副屏。");
  const status = snapshot.state.programStatus;
  if (status !== "READY" && status !== "ENDED") throw new Error("只能在节目准备或已结束状态载入最新配置。");
  return snapshot.configurationRevision === revision ? snapshot : updateBrowserRuntime(target, createBrowserRuntime(target));
}

export function subscribeRuntime(listener: (snapshot: RuntimeSnapshot) => void): () => void {
  if (window.showOS) return window.showOS.onRuntimeSnapshotChanged(listener);
  browserListeners.add(listener);
  return () => browserListeners.delete(listener);
}

export function subscribeSecondaryRuntime(listener: (snapshot: RuntimeSnapshot | null) => void): () => void {
  if (window.showOS) return window.showOS.onSecondaryRuntimeSnapshotChanged(listener);
  browserSecondaryRuntimeListeners.add(listener);
  return () => browserSecondaryRuntimeListeners.delete(listener);
}

export function subscribeBarrage(listener: (snapshot: BarrageSnapshot) => void): () => void {
  if (window.showOS) return window.showOS.onBarrageSnapshotChanged(listener);
  browserBarrageListeners.add(listener);
  return () => browserBarrageListeners.delete(listener);
}

export function subscribeRelay(listener: (info: RelayConnectionInfo) => void): () => void {
  if (window.showOS) return window.showOS.onRelayStatusChanged(listener);
  browserRelayListeners.add(listener);
  return () => browserRelayListeners.delete(listener);
}

export async function openRuntimeWindow(): Promise<void> {
  if (window.showOS) {
    await window.showOS.openRuntimeWindow();
    return;
  }
  const url = new URL(window.location.href);
  url.searchParams.set("window", "runtime");
  const popup = window.open(url.toString(), "showos-runtime", "popup,width=1440,height=900");
  if (!popup) window.location.assign(url.toString());
}

export async function openOutputWindow(target: "main" | "secondary"): Promise<void> {
  if (!window.showOS) throw new Error("桌面桥接不可用");
  await window.showOS.openOutputWindow(target);
}
