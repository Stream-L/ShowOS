import type { ProjectManifest } from "@showos/project-store";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join, resolve } from "node:path";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { app, BrowserWindow, clipboard, dialog, ipcMain, screen, shell } from "electron";
import { DEFAULT_PROGRAM_ESTIMATE_MS, type RuntimeCommand, type RuntimeProgram } from "@showos/domain";
import type { InstructionRecord, RoleRecord, TerminalAccessConfig } from "@showos/project-store";
import { ProjectStore } from "@showos/project-store";
import { DESKTOP_CHANNELS } from "../shared/desktop-api.js";
import { BarrageServer } from "./barrage-server.js";
import { readRelayClientConfig, RelayClient, type RelayConnectionInfo } from "./relay-client.js";
import { RuntimeAuthority } from "./runtime-authority.js";
import { TerminalServer, type TerminalServerInfo } from "./terminal-server.js";
import { readBlockedWordFile } from "./blocked-word-file.js";

const currentDirectory = dirname(fileURLToPath(import.meta.url));
let projectStore: ProjectStore;
let runtimeAuthority: RuntimeAuthority;
let terminalServer: TerminalServer;
let barrageServer: BarrageServer;
let barrageHost = "127.0.0.1";
let relayClient: RelayClient | null = null;
let relayInfo: RelayConnectionInfo = { configured: false, status: "DISABLED", baseUrl: null, channelId: null, error: null };
let editorWindow: BrowserWindow | null = null;
let runtimeWindow: BrowserWindow | null = null;
let mainOutputWindow: BrowserWindow | null = null;
let secondaryOutputWindow: BrowserWindow | null = null;
let isQuitting = false;
let allowRuntimeClose = false;
let runtimeClosePromptActive = false;
let projectDialogActive = false;
const terminalHost = process.argv.find((argument) => argument.startsWith("--terminal-host="))?.slice("--terminal-host=".length) || "127.0.0.1";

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

function createBlankProgram(): RuntimeProgram {
  return {
    id: randomUUID(),
    name: "未命名节目",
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

function rendererUrl(windowName: "editor" | "runtime" | "output", target?: "main" | "secondary"): URL | null {
  const developmentUrl = process.env.ELECTRON_RENDERER_URL;
  if (!developmentUrl) return null;
  const url = new URL(developmentUrl);
  url.searchParams.set("window", windowName);
  if (target) url.searchParams.set("target", target);
  return url;
}

type WindowName = "editor" | "runtime" | "main-output" | "secondary-output";

function createWindow(windowName: WindowName): BrowserWindow {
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
    void window.loadURL(url.toString());
  } else {
    void window.loadFile(join(currentDirectory, "../renderer/index.html"), {
      query: { window: rendererName, ...(target ? { target } : {}) }
    });
  }

  return window;
}

async function openRuntimeWindow(): Promise<void> {
  const snapshot = runtimeAuthority.getSnapshot();
  const latestRevision = projectStore.getConfig().configurationRevision;
  if (snapshot.configurationRevision !== latestRevision && (snapshot.state.programStatus === "READY" || snapshot.state.programStatus === "ENDED")) {
    syncRuntimeConfiguration();
  }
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

function syncRuntimeConfiguration(): ReturnType<RuntimeAuthority["getSnapshot"]> {
  const snapshot = runtimeAuthority.getSnapshot();
  const status = snapshot.state.programStatus;
  if (status !== "READY" && status !== "ENDED") {
    throw new Error("只能在节目准备或已结束状态载入最新配置。请先暂停现场编辑，结束当前节目后再同步。");
  }
  const config = projectStore.getConfig();
  if (snapshot.configurationRevision === config.configurationRevision) return snapshot;
  runtimeAuthority = new RuntimeAuthority(projectStore, true);
  broadcastRuntimeSnapshot();
  return runtimeAuthority.getSnapshot();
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
      runtimeAuthority.dispatch({ type: "END_PROGRAM" });
      broadcastRuntimeSnapshot();
    }
    allowRuntimeClose = true;
    window.close();
  } finally {
    runtimeClosePromptActive = false;
  }
}

function openOutputWindow(target: "main" | "secondary"): void {
  const existing = target === "main" ? mainOutputWindow : secondaryOutputWindow;
  if (existing && !existing.isDestroyed()) {
    existing.show();
    existing.focus();
    return;
  }
  const output = createWindow(target === "main" ? "main-output" : "secondary-output");
  positionOutputWindow(output, target === "main" ? 1 : 2);
  if (target === "main") {
    mainOutputWindow = output;
    output.on("closed", () => { mainOutputWindow = null; });
  } else {
    secondaryOutputWindow = output;
    output.on("closed", () => { secondaryOutputWindow = null; });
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

async function selectProjectPath(mode: "create" | "existing" | "copy"): Promise<string | undefined> {
  if (mode !== "existing") {
    const options: Electron.SaveDialogOptions = {
      title: mode === "copy" ? "另存为 Show" : "新建 .show 工程",
      buttonLabel: mode === "copy" ? "保存并打开副本" : "新建并切换",
      defaultPath: join(dirname(projectStore.root), mode === "copy" ? projectStore.getConfig().manifest.name + " - 副本.show" : "新建演出.show"),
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
  const status = runtimeAuthority.getSnapshot().state.programStatus;
  if (!runtimeWindow && !mainOutputWindow && !secondaryOutputWindow && status !== "PLAYING" && status !== "PAUSED") return true;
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

async function selectAndReplaceProject(mode: "create" | "existing" | "copy"): Promise<ReturnType<ProjectStore["getConfig"]> | null> {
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
    if (mode === "copy") projectStore.saveAs(path);
    return await replaceProject(path, mode === "create" ? "create" : "existing");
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
  runtimeAuthority = nextAuthority;
  await restartTerminalServer();
  await applyBarrageConfiguration(projectStore.getConfig().barrageConfig, true);
  broadcastRuntimeSnapshot();
  rememberProject(projectStore.root);
  return projectStore.getConfig();
}

function rememberProject(path: string): void {
  try {
    const directory = app.getPath("userData");
    mkdirSync(directory, { recursive: true });
    const target = join(directory, "last-show.json");
    const temporary = target + "-" + process.pid;
    writeFileSync(temporary, JSON.stringify(path), "utf8");
    renameSync(temporary, target);
  } catch {
    console.warn("ShowOS 无法记录最近打开的工程。");
  }
}

function copyDefaultShow(template: string, destination: string): void {
  const parent = dirname(destination);
  mkdirSync(parent, { recursive: true });
  const staging = mkdtempSync(join(parent, ".default-show-"));
  try {
    const manifest = JSON.parse(readFileSync(join(template, "manifest.json"), "utf8")) as ProjectManifest;
    const now = new Date().toISOString();
    copyFileSync(join(template, "show.db"), join(staging, "show.db"));
    writeFileSync(join(staging, "manifest.json"), JSON.stringify({
      ...manifest, projectId: randomUUID(), createdAt: now, updatedAt: now
    }, null, 2) + "\n", "utf8");
    try {
      renameSync(staging, destination);
    } catch (error) {
      // Another launcher may already have published the local copy.
      if (!existsSync(destination)) throw error;
    }
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

function openStartupProject(explicit: string | undefined): ProjectStore {
  const defaults = { defaultBlockedWords: loadDefaultBlockedWords() };
  if (explicit) return ProjectStore.open(explicit, [createBlankProgram()], defaults);
  try {
    const path: unknown = JSON.parse(readFileSync(join(app.getPath("userData"), "last-show.json"), "utf8"));
    if (typeof path === "string") return ProjectStore.open(path, [createBlankProgram()], { ...defaults, mode: "existing" });
  } catch {
    // A moved or unavailable Show falls back to the local default.
  }
  const root = app.isPackaged ? dirname(process.execPath) : process.env.SHOWOS_SOURCE_ROOT || resolve(app.getAppPath(), "..", "..");
  const legacy = join(root, "shows", "未命名演出.show");
  const local = join(app.getPath("userData"), "shows", "默认演出.show");
  const template = join(root, "shows", "默认演出.show");
  const hasProjectFiles = (path: string): boolean => existsSync(join(path, "manifest.json")) && existsSync(join(path, "show.db"));
  try {
    if (!existsSync(local) && !hasProjectFiles(legacy) && hasProjectFiles(template)) {
      copyDefaultShow(template, local);
    }
    if (existsSync(local)) return ProjectStore.open(local, [createBlankProgram()], { ...defaults, mode: "existing" });
  } catch (error) {
    console.warn("ShowOS 无法打开默认工程副本。", error);
  }
  return ProjectStore.open(legacy, [createBlankProgram()], defaults);
}

app.whenReady().then(async () => {
  const showArgument = process.argv.find((argument) => argument.startsWith("--show="))?.slice("--show=".length);
  projectStore = openStartupProject(showArgument);
  rememberProject(projectStore.root);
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
  ipcMain.handle(DESKTOP_CHANNELS.saveProject, () => projectStore.save());
  ipcMain.handle(DESKTOP_CHANNELS.saveProjectAs, () => selectAndReplaceProject("copy"));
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
  ipcMain.handle(DESKTOP_CHANNELS.saveTerminalAccessConfig, async (_event, config: TerminalAccessConfig) => {
    const saved = projectStore.saveTerminalAccessConfig(config);
    await restartTerminalServer();
    return saved;
  });
  ipcMain.handle(DESKTOP_CHANNELS.getResourceUrl, (_event, relativePath: string) => {
    try {
      const path = projectStore.resolveResource(relativePath);
      return existsSync(path) ? pathToFileURL(path).toString() : null;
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
  ipcMain.handle(DESKTOP_CHANNELS.syncRuntimeConfiguration, () => syncRuntimeConfiguration());
  ipcMain.handle(DESKTOP_CHANNELS.getBarrageInfo, () => barrageServer.getInfo());
  ipcMain.handle(DESKTOP_CHANNELS.getBarrageSnapshot, () => barrageServer.getSnapshot());
  ipcMain.handle(DESKTOP_CHANNELS.dispatchBarrageCommand, (_event, command) => barrageServer.dispatch(command));
  ipcMain.handle(DESKTOP_CHANNELS.getRelayInfo, () => relayInfo);
  ipcMain.handle(DESKTOP_CHANNELS.openRuntimeWindow, () => openRuntimeWindow());
  ipcMain.handle(DESKTOP_CHANNELS.openOutputWindow, (_event, target: "main" | "secondary") => {
    if (target !== "main" && target !== "secondary") throw new Error("未知输出端");
    openOutputWindow(target);
  });
  ipcMain.handle(DESKTOP_CHANNELS.dispatchRuntimeCommand, (_event, command: RuntimeCommand) => {
    const result = runtimeAuthority.dispatch(command);
    broadcastRuntimeSnapshot();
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
