import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join, resolve } from "node:path";
import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { app, BrowserWindow, clipboard, dialog, ipcMain, screen, shell } from "electron";
import { createProgramDraft, getCurrentProgram, timelineEnd, type RuntimeCommand } from "@showos/domain";
import type { InstructionRecord, RoleRecord, SecondaryStageConfig, TerminalAccessConfig } from "@showos/project-store";
import { ProjectStore } from "@showos/project-store";
import { DESKTOP_CHANNELS, matchesTimelineProgress, type StageTarget, type TimelineProgressReport } from "../shared/desktop-api.js";
import { BarrageServer } from "./barrage-server.js";
import { readRelayClientConfig, RelayClient, type RelayConnectionInfo } from "./relay-client.js";
import { mkdirSync as ensureProfileDirectory } from "node:fs";
import { RuntimeAuthority } from "./runtime-authority.js";
import { INITIAL_BLACKOUT, restoreBlackoutOutput, type BlackoutState } from "../shared/desktop-api.js";
import { TerminalServer, type TerminalServerInfo } from "./terminal-server.js";
import { readBlockedWordFile } from "./blocked-word-file.js";

const currentDirectory = dirname(fileURLToPath(import.meta.url));
let projectStore: ProjectStore;
let runtimeAuthority: RuntimeAuthority;
let secondaryRuntimeAuthority: RuntimeAuthority | null = null;
let terminalServer: TerminalServer;
let barrageServer: BarrageServer;
let barrageHost = "127.0.0.1";
let relayClient: RelayClient | null = null;
let relayInfo: RelayConnectionInfo = { configured: false, status: "DISABLED", baseUrl: null, channelId: null, error: null };
let editorWindow: BrowserWindow | null = null;
const timelineProgress = new Map<StageTarget, TimelineProgressReport>();
let runtimeWindow: BrowserWindow | null = null;
let blackout = INITIAL_BLACKOUT;
let mainOutputWindow: BrowserWindow | null = null;
let secondaryOutputWindow: BrowserWindow | null = null;
let isQuitting = false;
let allowRuntimeClose = false;
let runtimeClosePromptActive = false;
let projectDialogActive = false;
const terminalHost = process.argv.find((argument) => argument.startsWith("--terminal-host="))?.slice("--terminal-host=".length) || "127.0.0.1";

const userData = app.getPath("userData");
if (userData === join(app.getPath("appData"), app.getName())) {
  const experimentProfile = join(app.getPath("appData"), "ShowOS Timeline Experiment");
  ensureProfileDirectory(experimentProfile, { recursive: true });
  app.setPath("userData", experimentProfile);
}

function createTerminalServer(): TerminalServer {
  const access = projectStore.getConfig().terminalAccessConfig;
  return new TerminalServer(
    () => runtimeAuthority.getSnapshot(),
    () => projectStore.getConfig(),
    access.mode === "FIXED" ? access.fixedJoinCode : null
  );
}

async function restartTerminalServer(): Promise<TerminalServerInfo> {
  terminalServer?.close();
  terminalServer = createTerminalServer();
  try {
    return await terminalServer.listen(terminalHost);
  } catch {
    terminalServer.close();
    terminalServer = createTerminalServer();
    return terminalServer.listen(terminalHost, 0);
  }
}

function createBlankProgram(): ReturnType<typeof createProgramDraft> {
  return createProgramDraft(randomUUID());
}

function rendererUrl(windowName: "editor" | "runtime" | "output", target?: "main" | "secondary"): URL | null {
  const developmentUrl = process.env.ELECTRON_RENDERER_URL;
  if (!developmentUrl) return null;
  const url = new URL(developmentUrl);
  url.searchParams.set("window", windowName);
  if (target) url.searchParams.set("target", target);
  return url;
}

type WindowName = "editor" | "runtime" | "main-output" | "secondary-output";

function createWindow(windowName: WindowName, editSecondary = false): BrowserWindow {
  const isRuntime = windowName === "runtime";
  const isOutput = windowName.endsWith("-output");
  const target = windowName === "main-output" ? "main" : windowName === "secondary-output" ? "secondary" : undefined;
  const window = new BrowserWindow({
    width: isOutput ? 1920 : isRuntime ? 1440 : 1480,
    height: isOutput ? 1080 : isRuntime ? 900 : 940,
    minWidth: isOutput ? 640 : isRuntime ? 1120 : 1180,
    minHeight: isOutput ? 360 : isRuntime ? 720 : 760,
    title: isOutput ? `ShowOS ${target === "main" ? "MAIN" : "SECONDARY"}` : isRuntime ? "ShowOS 中控" : "ShowOS",
    backgroundColor: isOutput ? "#000000" : isRuntime ? "#121918" : "#f3f5f4",
    frame: !isOutput || screen.getAllDisplays().length === 1,
    show: false,
    webPreferences: {
      preload: join(currentDirectory, "../preload/index.mjs"),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: !isOutput,
      ...(isOutput ? { autoplayPolicy: "no-user-gesture-required" as const } : {}),
      // The bundled preload is ESM. Electron cannot execute an ESM preload in
      // a sandboxed renderer; context isolation stays on and Node stays off.
      sandbox: false
    }
  });

  window.setMenuBarVisibility(false);
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL) => {
    console.error(`ShowOS ${windowName} failed to load (${errorCode}): ${errorDescription} ${validatedURL}`);
  });
  window.webContents.on("render-process-gone", (_event, details) => {
    console.error(`ShowOS ${windowName} renderer exited: ${details.reason}`);
  });
  if (isOutput) {
    window.webContents.on("before-input-event", (event, input) => {
      if (input.type !== "keyDown") return;
      if (input.key === "F11") {
        window.setFullScreen(!window.isFullScreen());
        event.preventDefault();
      } else if (input.key === "Escape" && window.isFullScreen()) {
        window.setFullScreen(false);
        event.preventDefault();
      }
    });
  }
  window.once("ready-to-show", () => window.show());

  const rendererName: "editor" | "runtime" | "output" = windowName === "editor" ? "editor" : windowName === "runtime" ? "runtime" : "output";
  const url = rendererUrl(rendererName, target);
  if (url) {
    if (editSecondary) url.searchParams.set("view", "secondary");
    void window.loadURL(url.toString());
  } else {
    void window.loadFile(join(currentDirectory, "../renderer/index.html"), {
      query: { window: rendererName, ...(target ? { target } : {}), ...(editSecondary ? { view: "secondary" } : {}) }
    });
  }

  return window;
}

function getSecondaryRuntimeAuthority(unlocked = projectStore.getConfig().secondaryStageConfig.unlocked): RuntimeAuthority | null {
  if (!unlocked) return null;
  return secondaryRuntimeAuthority ??= new RuntimeAuthority(projectStore, false, "secondary");
}

function getRuntimeAuthority(target: StageTarget): RuntimeAuthority {
  if (target === "main") return runtimeAuthority;
  if (target !== "secondary") throw new Error("未知中控面板。");
  const authority = getSecondaryRuntimeAuthority();
  if (!authority) throw new Error("请先在节目流程解锁副屏。");
  return authority;
}

function dispatchStageCommand(target: StageTarget, command: RuntimeCommand) {
  return getRuntimeAuthority(target).dispatch(command, readTimelineProgress(target, false)?.positionMs);
}

function autoSyncRuntime(target: StageTarget): void {
  const authority = target === "main" ? runtimeAuthority : getSecondaryRuntimeAuthority();
  const status = authority?.getSnapshot().state.programStatus;
  if (status === "READY" || status === "ENDED") syncRuntimeConfiguration(target);
}

function openSecondaryEditor(): void {
  if (!projectStore.getConfig().secondaryStageConfig.unlocked) throw new Error("请先在节目流程解锁副屏。");
  if (!editorWindow || editorWindow.isDestroyed()) {
    editorWindow = createWindow("editor", true);
    editorWindow.on("closed", () => { editorWindow = null; });
    return;
  }
  if (editorWindow.isMinimized()) editorWindow.restore();
  editorWindow.show();
  editorWindow.focus();
  editorWindow.webContents.send(DESKTOP_CHANNELS.showSecondaryEditor);
}

async function openRuntimeWindow(): Promise<void> {
  autoSyncRuntime("main");
  autoSyncRuntime("secondary");
  if (runtimeWindow && !runtimeWindow.isDestroyed()) {
    runtimeWindow.show();
    runtimeWindow.focus();
  } else {
    allowRuntimeClose = false;
    runtimeWindow = createWindow("runtime");
    runtimeWindow.on("close", (event) => {
      if (isQuitting || allowRuntimeClose) return;
      event.preventDefault();
      void confirmRuntimeClose();
    });
    runtimeWindow.on("closed", () => {
      runtimeWindow = null;
      closeOutputWindows();
      if (isQuitting) return;
      if (!editorWindow || editorWindow.isDestroyed()) {
        editorWindow = createWindow("editor");
        editorWindow.on("closed", () => {
          editorWindow = null;
        });
      } else {
        if (editorWindow.isMinimized()) editorWindow.restore();
        editorWindow.show();
        editorWindow.focus();
      }
    });
  }
}

function syncRuntimeConfiguration(target: StageTarget = "main"): ReturnType<RuntimeAuthority["getSnapshot"]> {
  const snapshot = getRuntimeAuthority(target).getSnapshot();
  const status = snapshot.state.programStatus;
  if (status !== "READY" && status !== "ENDED") {
    throw new Error("只能在节目准备或已结束状态载入最新配置。请先暂停现场编辑，结束当前节目后再同步。");
  }
  const config = projectStore.getConfig();
  const revision = target === "main" ? config.configurationRevision : config.secondaryStageConfig.configurationRevision;
  if (snapshot.configurationRevision === revision) return snapshot;
  const updated = new RuntimeAuthority(projectStore, true, target);
  if (target === "main") {
    runtimeAuthority = updated;
    broadcastRuntimeSnapshot();
  } else {
    secondaryRuntimeAuthority = updated;
    broadcastSecondaryRuntimeSnapshot();
  }
  return updated.getSnapshot();
}

async function confirmRuntimeClose(): Promise<void> {
  const window = runtimeWindow;
  if (!window || window.isDestroyed() || runtimeClosePromptActive) return;
  runtimeClosePromptActive = true;
  try {
    const result = await dialog.showMessageBox(window, {
      type: "question",
      title: "关闭 ShowOS 中控",
      message: "要停止当前运行，还是让 Runtime 在后台继续？",
      detail: "仅后台运行会隐藏中控窗口，并保持大屏输出和岗位终端同步。",
      buttons: ["停止并关闭", "仅后台运行", "取消"],
      defaultId: 2,
      cancelId: 2,
      noLink: true
    });
    if (window !== runtimeWindow || window.isDestroyed()) return;
    if (result.response === 1) {
      window.hide();
      editorWindow?.show();
      editorWindow?.focus();
      return;
    }
    if (result.response !== 0) return;
    const status = runtimeAuthority.getSnapshot().state.programStatus;
    if (status === "PLAYING" || status === "PAUSED") {
      runtimeAuthority.dispatch({ type: "END_PROGRAM" }, readTimelineProgress("main", false)?.positionMs);
      broadcastRuntimeSnapshot();
    }
    const secondary = getSecondaryRuntimeAuthority();
    const secondaryStatus = secondary?.getSnapshot().state.programStatus;
    if (secondaryStatus === "PLAYING" || secondaryStatus === "PAUSED") {
      secondary?.dispatch({ type: "END_PROGRAM" }, readTimelineProgress("secondary", false)?.positionMs);
      broadcastSecondaryRuntimeSnapshot();
    }
    allowRuntimeClose = true;
    window.close();
  } finally {
    runtimeClosePromptActive = false;
  }
}

function readTimelineProgress(target: StageTarget, requireWindow = true): TimelineProgressReport | null {
  const report = timelineProgress.get(target);
  if (!report) return null;
  const output = target === "main" ? mainOutputWindow : secondaryOutputWindow;
  if (requireWindow && (!output || output.isDestroyed())) return null;
  const authority = target === "main" ? runtimeAuthority : secondaryRuntimeAuthority;
  return authority && matchesTimelineProgress(report, authority.getSnapshot()) ? report : null;
}

function publishTimelineProgress(target: StageTarget, report: TimelineProgressReport | null): void {
  if (runtimeWindow && !runtimeWindow.isDestroyed()) {
    runtimeWindow.webContents.send(DESKTOP_CHANNELS.timelineProgressChanged, target, report);
  }
}

function openOutputWindow(target: StageTarget): void {
  const existing = target === "main" ? mainOutputWindow : secondaryOutputWindow;
  if (existing && !existing.isDestroyed()) {
    existing.show();
    existing.focus();
    return;
  }
  const output = createWindow(target === "main" ? "main-output" : "secondary-output");
  output.webContents.setAudioMuted(blackout.outputs[target]);
  positionOutputWindow(output, target === "main" ? 1 : 2);
  if (target === "main") {
    mainOutputWindow = output;
    output.on("closed", () => { mainOutputWindow = null; publishTimelineProgress("main", null); });
  } else {
    secondaryOutputWindow = output;
    output.on("closed", () => { secondaryOutputWindow = null; publishTimelineProgress("secondary", null); });
  }
}

function closeOutputWindows(): void {
  if (mainOutputWindow && !mainOutputWindow.isDestroyed()) mainOutputWindow.close();
  if (secondaryOutputWindow && !secondaryOutputWindow.isDestroyed()) secondaryOutputWindow.close();
}

function positionOutputWindow(window: BrowserWindow, preferredDisplayIndex: number): void {
  const displays = screen.getAllDisplays();
  const display = displays[preferredDisplayIndex] ?? displays[displays.length - 1] ?? screen.getPrimaryDisplay();
  if (displays.length === 1) {
    const width = Math.min(1100, Math.max(640, display.workArea.width - 100));
    const height = Math.min(680, Math.max(360, display.workArea.height - 140));
    const offset = preferredDisplayIndex === 1 ? 20 : 60;
    window.setBounds({
      width,
      height,
      x: Math.min(display.workArea.x + display.workArea.width - width, display.workArea.x + Math.max(10, Math.floor((display.workArea.width - width) / 2)) + offset),
      y: Math.min(display.workArea.y + display.workArea.height - height, display.workArea.y + Math.max(10, Math.floor((display.workArea.height - height) / 2)) + offset)
    });
    return;
  }
  window.setBounds(display.bounds);
}

function broadcastRuntimeSnapshot(): void {
  const snapshot = runtimeAuthority.getSnapshot();
  terminalServer?.broadcast(snapshot);
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send(DESKTOP_CHANNELS.runtimeSnapshotChanged, snapshot);
    }
  }
}

function broadcastSecondaryStageConfig(config: SecondaryStageConfig): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(DESKTOP_CHANNELS.secondaryStageConfigChanged, config);
  }
}

function broadcastSecondaryRuntimeSnapshot(unlocked?: boolean): void {
  const snapshot = getSecondaryRuntimeAuthority(unlocked)?.getSnapshot() ?? null;
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(DESKTOP_CHANNELS.secondaryRuntimeSnapshotChanged, snapshot);
  }
}

function publishBlackout(next: BlackoutState): void {
  blackout = next;
  if (mainOutputWindow && !mainOutputWindow.isDestroyed()) mainOutputWindow.webContents.setAudioMuted(next.outputs.main);
  if (secondaryOutputWindow && !secondaryOutputWindow.isDestroyed()) secondaryOutputWindow.webContents.setAudioMuted(next.outputs.secondary);
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(DESKTOP_CHANNELS.blackoutChanged, next);
  }
}

function setBlackout(active: boolean): BlackoutState {
  const entering = active && !blackout.active;
  if (entering) publishBlackout({ active: true, outputs: { main: true, secondary: true } });
  if (!blackout.active) return blackout;

  const failures: string[] = [];
  try {
    if (entering || barrageServer.getSnapshot().displayEnabled) barrageServer.dispatch({ type: "HIDE" });
  } catch {
    failures.push("弹幕");
  }
  for (const target of ["main", "secondary"] as const) {
    try {
      const authority = target === "main" ? runtimeAuthority : getSecondaryRuntimeAuthority();
      if (authority?.getSnapshot().state.programStatus !== "PLAYING") continue;
      dispatchStageCommand(target, { type: "PAUSE_PROGRAM" });
      if (target === "main") broadcastRuntimeSnapshot();
      else broadcastSecondaryRuntimeSnapshot();
    } catch {
      failures.push(target === "main" ? "主屏节目" : "副屏节目");
    }
  }
  if (failures.length) throw new Error("舞台已切黑并静音，以下项目停止失败：" + failures.join("、") + "。请再次解除保险以重试。");
  if (!active) publishBlackout({ ...blackout, active: false });
  return blackout;
}

function broadcastBarrageSnapshot(): void {
  const snapshot = barrageServer?.getSnapshot();
  if (!snapshot) return;
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(DESKTOP_CHANNELS.barrageSnapshotChanged, snapshot);
  }
}

async function applyBarrageConfiguration(config: ReturnType<ProjectStore["getConfig"]>["barrageConfig"], switchingProject = false): Promise<void> {
  if (switchingProject) barrageServer.resetForProject(config);
  else barrageServer.updateConfig(config);
  if (config.internalServiceEnabled && !barrageServer.getInfo()) {
    try {
      await barrageServer.listen(barrageHost);
    } catch {
      barrageServer.close();
      await barrageServer.listen(barrageHost, 0);
    }
  } else if (!config.internalServiceEnabled) {
    barrageServer.close();
  }
}

function setRelayInfo(info: RelayConnectionInfo): void {
  relayInfo = info;
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(DESKTOP_CHANNELS.relayStatusChanged, relayInfo);
  }
}

function defaultBlockedWordFile(): string {
  const appPath = app.getAppPath();
  return app.isPackaged ? join(appPath, "block_words.txt") : resolve(appPath, "..", "..", "block_words.txt");
}

function loadDefaultBlockedWords(): readonly string[] {
  const path = defaultBlockedWordFile();
  if (!existsSync(path)) return [];
  try {
    return readBlockedWordFile(path);
  } catch (error) {
    console.warn("ShowOS 无法读取默认词库", error instanceof Error ? error.message : "");
    return [];
  }
}

async function selectProjectPath(mode: "create" | "existing"): Promise<string | undefined> {
  if (mode === "create") {
    const options: Electron.SaveDialogOptions = {
      title: "新建 .show 工程",
      buttonLabel: "新建并切换",
      defaultPath: join(dirname(projectStore.root), "新建演出.show"),
      filters: [{ name: "ShowOS 工程", extensions: ["show", "showos"] }]
    };
    const result = editorWindow ? await dialog.showSaveDialog(editorWindow, options) : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return undefined;
    return /\.(?:showos|show)$/i.test(result.filePath) ? result.filePath : `${result.filePath}.show`;
  }
  const options: Electron.OpenDialogOptions = {
    properties: ["openDirectory"],
    title: "切换 Show（选择 .show 或 .showos 工程目录）",
    buttonLabel: "切换 Show",
    defaultPath: dirname(projectStore.root)
  };
  const result = editorWindow ? await dialog.showOpenDialog(editorWindow, options) : await dialog.showOpenDialog(options);
  return result.canceled ? undefined : result.filePaths[0];
}

async function confirmProjectChange(): Promise<boolean> {
  const mainStatus = runtimeAuthority.getSnapshot().state.programStatus;
  const secondaryStatus = getSecondaryRuntimeAuthority()?.getSnapshot().state.programStatus;
  const active = [mainStatus, secondaryStatus].some((status) => status === "PLAYING" || status === "PAUSED");
  if (!runtimeWindow && !mainOutputWindow && !secondaryOutputWindow && !active) return true;
  const options: Electron.MessageBoxOptions = {
    type: "question",
    title: "切换 Show",
    message: "切换工程将关闭当前中控和舞台输出。",
    detail: "当前运行记录保存在原工程中。",
    buttons: ["切换 Show", "取消"],
    defaultId: 1,
    cancelId: 1,
    noLink: true
  };
  const result = editorWindow ? await dialog.showMessageBox(editorWindow, options) : await dialog.showMessageBox(options);
  return result.response === 0;
}

async function selectAndReplaceProject(mode: "create" | "existing"): Promise<ReturnType<ProjectStore["getConfig"]> | null> {
  if (projectDialogActive) return null;
  projectDialogActive = true;
  try {
    const selected = await selectProjectPath(mode);
    if (!selected) return null;
    const path = resolve(selected);
    const active = projectStore.root;
    const sameProject = process.platform === "win32" ? path.toLowerCase() === active.toLowerCase() : path === active;
    if (mode === "existing" && sameProject) return projectStore.getConfig();
    if (!(await confirmProjectChange())) return null;
    return await replaceProject(path, mode);
  } finally {
    projectDialogActive = false;
  }
}

async function replaceProject(projectRoot: string, mode: "create" | "existing"): Promise<ReturnType<ProjectStore["getConfig"]>> {
  const nextStore = ProjectStore.open(projectRoot, [createBlankProgram()], { mode, defaultBlockedWords: loadDefaultBlockedWords() });
  let nextAuthority: RuntimeAuthority;
  try {
    nextAuthority = new RuntimeAuthority(nextStore);
  } catch (error) {
    nextStore.close();
    throw error;
  }

  allowRuntimeClose = true;
  runtimeWindow?.close();
  closeOutputWindows();
  projectStore?.close();
  projectStore = nextStore;
  publishBlackout(INITIAL_BLACKOUT);
  runtimeAuthority = nextAuthority;
  secondaryRuntimeAuthority = null;
  timelineProgress.clear();
  await restartTerminalServer();
  await applyBarrageConfiguration(projectStore.getConfig().barrageConfig, true);
  broadcastRuntimeSnapshot();
  return projectStore.getConfig();
}

app.whenReady().then(async () => {
  const showArgument = process.argv.find((argument) => argument.startsWith("--show="))?.slice("--show=".length);
  const defaultProject = join(app.getPath("userData"), "shows", "未命名演出.showos");
  projectStore = ProjectStore.open(showArgument || defaultProject, [createBlankProgram()], { defaultBlockedWords: loadDefaultBlockedWords() });
  runtimeAuthority = new RuntimeAuthority(projectStore);
  terminalServer = createTerminalServer();
  barrageServer = new BarrageServer(projectStore.getConfig().barrageConfig, broadcastBarrageSnapshot, (event) => projectStore.appendBarrageControlEvent(event), () => runtimeAuthority.getSnapshot().runtimeId);
  let terminalInfo: TerminalServerInfo;
  try {
    terminalInfo = await terminalServer.listen(terminalHost);
  } catch {
    terminalServer.close();
    terminalServer = createTerminalServer();
    terminalInfo = await terminalServer.listen(terminalHost, 0);
  }
  console.log(`ShowOS terminal: ${terminalInfo.url}  join code: ${terminalInfo.joinCode}`);
  barrageHost = process.argv.find((argument) => argument.startsWith("--barrage-host="))?.slice("--barrage-host=".length) || terminalHost;
  await applyBarrageConfiguration(projectStore.getConfig().barrageConfig);
  const initialBarrageInfo = barrageServer.getInfo();
  if (initialBarrageInfo) console.log(`ShowOS barrage: ${initialBarrageInfo.audienceUrl}`);
  try {
    const relayConfig = readRelayClientConfig(process.argv, process.env);
    if (relayConfig) {
      setRelayInfo({ configured: true, status: "CONNECTING", baseUrl: relayConfig.baseUrl, channelId: relayConfig.channelId, error: null });
      relayClient = new RelayClient(relayConfig, (message) => { barrageServer.receiveRelayMessage(message); }, (status) => {
        setRelayInfo({ configured: true, status, baseUrl: relayConfig.baseUrl, channelId: relayConfig.channelId, error: null });
        console.log(`ShowOS relay: ${status}`);
      });
      relayClient.start();
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    setRelayInfo({ configured: false, status: "DISABLED", baseUrl: null, channelId: null, error: message });
    console.error(`ShowOS relay configuration ignored: ${message}`);
  }
  ipcMain.handle(DESKTOP_CHANNELS.getProjectConfig, () => projectStore.getConfig());
  ipcMain.handle(DESKTOP_CHANNELS.openProject, () => selectAndReplaceProject("existing"));
  ipcMain.handle(DESKTOP_CHANNELS.createProject, () => selectAndReplaceProject("create"));
  ipcMain.handle(DESKTOP_CHANNELS.saveProjectPrograms, (_event, programs) => {
    const config = projectStore.savePrograms(programs);
    terminalServer.broadcast();
    return config;
  });
  ipcMain.handle(DESKTOP_CHANNELS.saveProjectRoles, (_event, roles: readonly RoleRecord[]) => {
    const config = projectStore.saveRoles(roles);
    terminalServer.broadcast();
    return config;
  });
  ipcMain.handle(DESKTOP_CHANNELS.saveProjectInstructions, (_event, instructions: readonly InstructionRecord[]) => {
    const config = projectStore.saveInstructions(instructions);
    terminalServer.broadcast();
    return config;
  });
  ipcMain.handle(DESKTOP_CHANNELS.saveBarrageConfig, async (_event, config) => {
    const saved = projectStore.saveBarrageConfig(config);
    await applyBarrageConfiguration(saved.barrageConfig);
    return saved;
  });
  ipcMain.handle(DESKTOP_CHANNELS.saveCoverImage, (_event, path: string) => {
    if (typeof path !== "string") throw new Error("无效的封面资源。");
    const saved = projectStore.saveCoverImage(path);
    broadcastSecondaryStageConfig(saved.secondaryStageConfig);
    terminalServer.broadcast();
    return saved;
  });
  ipcMain.handle(DESKTOP_CHANNELS.saveSecondaryStageConfig, (_event, config: SecondaryStageConfig) => {
    const wasUnlocked = projectStore.getConfig().secondaryStageConfig.unlocked;
    const saved = projectStore.saveSecondaryStageConfig(config);
    const { unlocked } = saved.secondaryStageConfig;
    if (wasUnlocked && !unlocked) {
      const secondary = getSecondaryRuntimeAuthority(wasUnlocked);
      if (secondary?.getSnapshot().state.programStatus === "PLAYING") secondary.dispatch({ type: "PAUSE_PROGRAM" }, readTimelineProgress("secondary", false)?.positionMs);
    }
    broadcastSecondaryStageConfig(saved.secondaryStageConfig);
    if (unlocked !== wasUnlocked) broadcastSecondaryRuntimeSnapshot(unlocked);
    return saved;
  });
  ipcMain.handle(DESKTOP_CHANNELS.saveTerminalAccessConfig, async (_event, config: TerminalAccessConfig) => {
    const saved = projectStore.saveTerminalAccessConfig(config);
    await restartTerminalServer();
    return saved;
  });
  ipcMain.handle(DESKTOP_CHANNELS.getResourceUrl, (_event, relativePath: string) => {
    try {
      projectStore.assertStageResource(relativePath);
      return pathToFileURL(projectStore.resolveResource(relativePath)).toString();
    } catch {
      return null;
    }
  });
  ipcMain.handle(DESKTOP_CHANNELS.scanResources, () => projectStore.scanResources());
  ipcMain.handle(DESKTOP_CHANNELS.openResourcesDirectory, () => shell.openPath(join(projectStore.root, "resources")));
  ipcMain.handle(DESKTOP_CHANNELS.importResource, async () => {
    const options: Electron.OpenDialogOptions = {
      properties: ["openFile"],
      title: "导入 ShowOS 资源",
      buttonLabel: "复制到当前 Show",
      filters: [
        { name: "ShowOS 支持的资源", extensions: ["mp4", "webm", "mov", "m4v", "mp3", "wav", "m4a", "aac", "ogg", "png", "jpg", "jpeg", "webp", "gif", "html", "htm", "txt"] },
        { name: "所有文件", extensions: ["*"] }
      ]
    };
    const result = editorWindow
      ? await dialog.showOpenDialog(editorWindow, options)
      : await dialog.showOpenDialog(options);
    const source = result.canceled ? undefined : result.filePaths[0];
    return source ? projectStore.importExternalFile(source) : null;
  });
  ipcMain.handle(DESKTOP_CHANNELS.getTerminalInfo, () => terminalServer.getInfo());
  ipcMain.handle(DESKTOP_CHANNELS.copyText, (_event, text: unknown) => {
    if (typeof text !== "string" || text.length > 2_048) throw new Error("复制内容无效");
    clipboard.writeText(text);
  });
  ipcMain.handle(DESKTOP_CHANNELS.getRuntimeSnapshot, () => runtimeAuthority.getSnapshot());
  ipcMain.handle(DESKTOP_CHANNELS.getBlackout, () => blackout);
  ipcMain.handle(DESKTOP_CHANNELS.setBlackout, (_event, active: boolean) => {
    if (typeof active !== "boolean") throw new Error("无效的黑屏操作。");
    return setBlackout(active);
  });
  ipcMain.handle(DESKTOP_CHANNELS.getSecondaryRuntimeSnapshot, () => getSecondaryRuntimeAuthority()?.getSnapshot() ?? null);
  ipcMain.handle(DESKTOP_CHANNELS.syncRuntimeConfiguration, (_event, target?: StageTarget) => syncRuntimeConfiguration(target));
  ipcMain.handle(DESKTOP_CHANNELS.getBarrageInfo, () => barrageServer.getInfo());
  ipcMain.handle(DESKTOP_CHANNELS.getBarrageSnapshot, () => barrageServer.getSnapshot());
  ipcMain.handle(DESKTOP_CHANNELS.dispatchBarrageCommand, (_event, command) => {
    if (blackout.active && command.type === "SHOW") throw new Error("请先解除保险黑屏。");
    return barrageServer.dispatch(command);
  });
  ipcMain.handle(DESKTOP_CHANNELS.getRelayInfo, () => relayInfo);
  ipcMain.handle(DESKTOP_CHANNELS.openRuntimeWindow, () => openRuntimeWindow());
  ipcMain.handle(DESKTOP_CHANNELS.openSecondaryEditor, () => openSecondaryEditor());
  ipcMain.handle(DESKTOP_CHANNELS.openOutputWindow, (_event, target: "main" | "secondary") => {
    if (target !== "main" && target !== "secondary") throw new Error("未知输出端");
    if (target === "secondary" && (!runtimeWindow || runtimeWindow.isDestroyed())) autoSyncRuntime(target);
    openOutputWindow(target);
  });
  ipcMain.handle(DESKTOP_CHANNELS.getTimelineProgress, (event, target: StageTarget) => {
    if (target !== "main" && target !== "secondary") return null;
    const output = target === "main" ? mainOutputWindow : secondaryOutputWindow;
    return readTimelineProgress(target, event.sender !== output?.webContents);
  });
  ipcMain.on(DESKTOP_CHANNELS.reportTimelineProgress, (event, target: StageTarget, report: TimelineProgressReport) => {
    if (target !== "main" && target !== "secondary") return;
    const output = target === "main" ? mainOutputWindow : secondaryOutputWindow;
    if (!output || event.sender !== output.webContents) return;
    const authority = target === "main" ? runtimeAuthority : secondaryRuntimeAuthority;
    if (!authority) return;
    const snapshot = authority.getSnapshot();
    if (!report || snapshot.state.programStatus !== "PLAYING" || !matchesTimelineProgress(report, snapshot)) return;
    const timeline = getCurrentProgram(snapshot).timeline;
    if (!timeline || !Number.isSafeInteger(report.positionMs) || report.positionMs < 0 || report.positionMs > timelineEnd(timeline)) return;
    if (!(report.status === "PLAYING" || report.status === "WAITING" || report.status === "MISSING" || report.status === "FINISHED")) return;
    timelineProgress.set(target, report);
    publishTimelineProgress(target, report);
  });
  ipcMain.handle(DESKTOP_CHANNELS.dispatchRuntimeCommand, (_event, command: RuntimeCommand, target: StageTarget = "main") => {
    if (command.type === "CONTROL_SECONDARY_STAGE") throw new Error("请在独立副屏节目单中控制输出。");
    const startsPlayback = command.type === "START_PROGRAM" || command.type === "RESUME_PROGRAM";
    if (blackout.active && startsPlayback) throw new Error("请先解除保险黑屏。");
    const result = dispatchStageCommand(target, command);
    if (target === "main") broadcastRuntimeSnapshot();
    else broadcastSecondaryRuntimeSnapshot();
    if (startsPlayback && (blackout.outputs.main || blackout.outputs.secondary)) {
      const next = restoreBlackoutOutput(blackout, target, !projectStore.getConfig().secondaryStageConfig.unlocked);
      if (next !== blackout) publishBlackout(next);
    }
    return result;
  });

  editorWindow = createWindow("editor");
  editorWindow.on("closed", () => {
    editorWindow = null;
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) editorWindow = createWindow("editor");
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", () => {
  isQuitting = true;
  terminalServer?.close();
  relayClient?.stop();
  barrageServer?.close();
  projectStore?.close();
});
