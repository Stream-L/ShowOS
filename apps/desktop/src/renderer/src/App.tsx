import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleStop,
  Clock3,
  Copy,
  FileInput,
  FolderOpen,
  HardDrive,
  Image,
  ListMusic,
  MessageCircle,
  MonitorPlay,
  Pause,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  ScanSearch,
  Settings2,
  SkipForward,
  Smartphone,
  SquareArrowOutUpRight,
  Users,
  X
} from "lucide-react";
import {
  DEFAULT_PROGRAM_ESTIMATE_MS,
  MAX_PROGRAM_DURATION_MS,
  MIN_PROGRAM_DURATION_MS,
  normalizeProgramDurationMs,
  getCurrentProgram,
  getNextProgram,
  getProgramEstimatedDurationMs,
  getRuntimeElapsedMs,
  isProgramVideo,
  type PauseScreen,
  type BarrageSnapshot,
  type RuntimeCommand,
  type RuntimeProgram,
  type RuntimeSnapshot
} from "@showos/domain";
import type { InstructionRecord, ProjectConfig, ResourceRecord, RoleRecord } from "@showos/project-store";
import logoUrl from "../../../resources/showos-mark.svg";
import { StageMedia } from "./StageMedia";
import { VideoProgress } from "./VideoProgress";
import {
  copyText,
  createProject,
  dispatchRuntimeCommand,
  dispatchBarrageCommand,
  getProjectConfig,
  getResourceUrl,
  getBarrageInfo,
  getBarrageSnapshot,
  getRelayInfo,
  getRuntimeSnapshot,
  getTerminalInfo,
  importResource,
  openOutputWindow,
  openProject,
  openResourcesDirectory,
  openRuntimeWindow,
  saveProjectInstructions,
  saveProjectPrograms,
  saveProjectRoles,
  saveBarrageConfig,
  saveTerminalAccessConfig,
  readMediaDurationMs,
  scanResources,
  subscribeRuntime,
  subscribeBarrage,
  subscribeRelay,
  syncRuntimeConfiguration
} from "./runtime-client";

type EditorView = "overview" | "programs" | "resources" | "roles" | "barrage" | "preflight" | "terminal";

const NAV_ITEMS: readonly { id: EditorView; label: string; icon: typeof Archive }[] = [
  { id: "overview", label: "工程概览", icon: Archive },
  { id: "programs", label: "节目流程", icon: ListMusic },
  { id: "resources", label: "资源池", icon: HardDrive },
  { id: "roles", label: "岗位与指令", icon: Users },
  { id: "barrage", label: "弹幕设置", icon: MessageCircle },
  { id: "preflight", label: "演出检查", icon: ScanSearch }
];

type ResourceTarget = "main" | "secondary";
function Brand(): React.JSX.Element {
  return (
    <div className="brand">
      <img src={logoUrl} alt="" />
      <div><strong>ShowOS</strong><span>晚会姬</span></div>
    </div>
  );
}

function formatDuration(duration: number | null): string {
  if (duration === null) return "开放时长";
  const minutes = Math.floor(duration / 60_000);
  const seconds = Math.floor((duration % 60_000) / 1_000);
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function formatProgramDuration(program: RuntimeProgram): string {
  return program.expectedDurationMs === null
    ? `约 ${formatDuration(getProgramEstimatedDurationMs(program))}`
    : formatDuration(program.expectedDurationMs);
}

function formatNextProgramDuration(program: RuntimeProgram): string {
  return program.expectedDurationMs === null
    ? `预计约 ${formatDuration(getProgramEstimatedDurationMs(program))}`
    : `预计 ${formatDuration(program.expectedDurationMs)}`;
}

async function synchronizeMediaDrivenDurations(config: ProjectConfig, resources: readonly ResourceRecord[]): Promise<ProjectConfig> {
  let changed = false;
  const programs = await Promise.all(config.programs.map(async (program) => {
    if (program.runMode !== "MEDIA_DRIVEN") return program;
    const resource = resources.find((item) => item.relativePath === program.mainStageLabel && (item.kind === "VIDEO" || item.kind === "AUDIO"));
    if (!resource) return program;
    let duration: number;
    try {
      duration = normalizeProgramDurationMs(await readMediaDurationMs(resource.relativePath, resource.kind))!;
    } catch {
      return program;
    }
    if (program.expectedDurationMs !== null && Math.abs(program.expectedDurationMs - duration) < 500) return program;
    changed = true;
    return { ...program, expectedDurationMs: duration };
  }));
  return changed ? saveProjectPrograms(programs) : config;
}

function outputBehaviorLabel(value: RuntimeProgram["preStartBehavior"]): string {
  return { BLACK: "主屏黑场", HOLD_PREVIOUS: "保持上一画面", POSTER: "显示节目封面", IMAGE: "显示指定图片", SHOW_COVER: "使用屏幕默认图片" }[value];
}

function endBehaviorLabel(value: RuntimeProgram["postEndBehavior"]): string {
  return { BLACK: "主屏黑场", HOLD_LAST_FRAME: "定格最后一帧", KEEP_CONTENT: "保持节目画面", IMAGE: "显示指定图片", SHOW_COVER: "使用屏幕默认图片" }[value];
}

export function App(): React.JSX.Element {
  const windowName = new URLSearchParams(window.location.search).get("window");
  if (!window.showOS && !import.meta.env.DEV) {
    return <div className="runtime-loading"><strong>ShowOS 桌面桥接不可用</strong><span>请从启动ShowOS.cmd 启动桌面应用，不要直接打开网页文件。</span></div>;
  }
  if (windowName === "output") return <OutputApp target={new URLSearchParams(window.location.search).get("target") === "secondary" ? "secondary" : "main"} />;
  return windowName === "runtime" ? <RuntimeApp /> : <EditorApp />;
}

function EditorApp(): React.JSX.Element {
  const [view, setView] = useState<EditorView>("programs");
  const [config, setConfig] = useState<ProjectConfig | null>(null);
  const [resources, setResources] = useState<readonly ResourceRecord[]>([]);
  const [selectedProgramId, setSelectedProgramId] = useState("");
  const [roleDraft, setRoleDraft] = useState<RoleRecord | null>(null);
  const [instructionDraft, setInstructionDraft] = useState<InstructionRecord | null>(null);
  const [resourceTarget, setResourceTarget] = useState<ResourceTarget | null>(null);
  const [terminalInfo, setTerminalInfo] = useState<Awaited<ReturnType<typeof getTerminalInfo>>>(null);
  const [barrageInfo, setBarrageInfo] = useState<Awaited<ReturnType<typeof getBarrageInfo>>>(null);
  const [relayInfo, setRelayInfo] = useState<Awaited<ReturnType<typeof getRelayInfo>> | null>(null);
  const [projectChanging, setProjectChanging] = useState(false);
  const [scanMessage, setScanMessage] = useState("正在扫描工程资源…");
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const mutationVersion = useRef(0);
  const programs = config?.programs ?? [];
  const roles = config?.roles ?? [];
  const instructions = config?.instructions ?? [];
  const selectedProgram = programs.find((program) => program.id === selectedProgramId) ?? programs[0];

  useEffect(() => {
    void Promise.all([getProjectConfig(), scanResources(), getTerminalInfo(), getBarrageInfo(), getRelayInfo()]).then(async ([loadedConfig, loadedResources, loadedTerminalInfo, loadedBarrageInfo, loadedRelayInfo]) => {
      applyConfig(await synchronizeMediaDrivenDurations(loadedConfig, loadedResources));
      setResources(loadedResources);
      setTerminalInfo(loadedTerminalInfo);
      setBarrageInfo(loadedBarrageInfo);
      setRelayInfo(loadedRelayInfo);
      setScanMessage(`已识别 ${loadedResources.length} 个项目内资源`);
    }).catch(showError);
    const unsubscribeRelay = subscribeRelay(setRelayInfo);
    return () => { unsubscribeRelay(); };
  }, []);

  function applyConfig(next: ProjectConfig): void {
    setConfig(next);
    setSelectedProgramId((current) => next.programs.some((program) => program.id === current) ? current : next.programs[0]?.id ?? "");
  }

  function showError(caught: unknown): void {
    setError(caught instanceof Error ? caught.message : "操作失败");
    setSaveState("error");
  }

  function queueSave(optimistic: ProjectConfig, operation: () => Promise<ProjectConfig>): void {
    if (projectChanging) return;
    const version = ++mutationVersion.current;
    setConfig(optimistic);
    setSaveState("saving");
    setError(null);
    saveQueue.current = saveQueue.current.catch(() => undefined).then(async () => {
      const saved = await operation();
      if (mutationVersion.current === version) {
        applyConfig(saved);
        setSaveState("saved");
      }
    }).catch(showError);
  }

  function commitPrograms(next: readonly RuntimeProgram[]): void {
    if (!config) return;
    queueSave({ ...config, programs: next }, () => saveProjectPrograms(next));
  }

  function commitBarrageConfig(next: ProjectConfig["barrageConfig"]): void {
    if (!config) return;
    queueSave({ ...config, barrageConfig: next }, async () => {
      const saved = await saveBarrageConfig(next);
      setBarrageInfo(await getBarrageInfo());
      return saved;
    });
  }

  async function updateProgram(patch: Partial<RuntimeProgram>): Promise<void> {
    if (!selectedProgram) return;
    let resolvedPatch = patch;
    if (patch.runMode === "MEDIA_DRIVEN") {
      const media = resources.find((resource) => resource.relativePath === selectedProgram.mainStageLabel && (resource.kind === "VIDEO" || resource.kind === "AUDIO"));
      if (media) {
        try {
          resolvedPatch = { ...patch, expectedDurationMs: normalizeProgramDurationMs(await readMediaDurationMs(media.relativePath, media.kind)) };
        } catch (caught) {
          showError(caught);
          return;
        }
      }
    }
    commitPrograms(programs.map((program) => program.id === selectedProgram.id ? { ...program, ...resolvedPatch } : program));
  }

  async function bindResource(target: ResourceTarget, resource: ResourceRecord | null): Promise<void> {
    if (!selectedProgram) return;
    let patch = resourcePatch(target, resource);
    if (target === "main" && selectedProgram.runMode === "MEDIA_DRIVEN") {
      if (!resource || (resource.kind !== "VIDEO" && resource.kind !== "AUDIO")) {
        showError(new Error("媒体驱动节目必须将视频或音频绑定为主屏资源。"));
        return;
      }
      try {
        patch = { ...patch, expectedDurationMs: normalizeProgramDurationMs(await readMediaDurationMs(resource.relativePath, resource.kind)) };
      } catch (caught) {
        showError(caught);
        return;
      }
    }
    await updateProgram(patch);
    setResourceTarget(null);
  }

  async function commitTerminalAccessConfig(next: ProjectConfig["terminalAccessConfig"]): Promise<void> {
    try {
      await saveQueue.current;
      setSaveState("saving");
      const saved = await saveTerminalAccessConfig(next);
      applyConfig(saved);
      setTerminalInfo(await getTerminalInfo());
      setSaveState("saved");
    } catch (caught) {
      showError(caught);
    }
  }

  function addProgram(): void {
    const program: RuntimeProgram = {
      id: crypto.randomUUID(),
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
    commitPrograms([...programs, program]);
    setSelectedProgramId(program.id);
  }

  function deleteProgram(): void {
    if (!selectedProgram) return;
    if (programs.length === 1) {
      setError("Show 至少需要保留一个节目。");
      return;
    }
    if (!window.confirm(`确认删除节目“${selectedProgram.name}”及其岗位指令？`)) return;
    const index = programs.findIndex((program) => program.id === selectedProgram.id);
    const next = programs.filter((program) => program.id !== selectedProgram.id);
    commitPrograms(next);
    setConfig((current) => current ? { ...current, instructions: current.instructions.filter((instruction) => instruction.programId !== selectedProgram.id) } : current);
    setSelectedProgramId(next[Math.min(index, next.length - 1)]!.id);
  }

  function moveProgram(direction: -1 | 1): void {
    if (!selectedProgram) return;
    const index = programs.findIndex((program) => program.id === selectedProgram.id);
    const target = index + direction;
    if (target < 0 || target >= programs.length) return;
    const next = [...programs];
    [next[index], next[target]] = [next[target]!, next[index]!];
    commitPrograms(next);
  }

  async function refreshResources(message = true): Promise<void> {
    try {
      const next = await scanResources();
      setResources(next);
      if (message) setScanMessage(`扫描完成 · 共 ${next.length} 个项目内资源`);
      setError(null);
    } catch (caught) {
      showError(caught);
    }
  }

  async function handleImport(): Promise<void> {
    try {
      const imported = await importResource();
      if (!imported) return;
      await refreshResources(false);
      setScanMessage(`已导入 ${imported.displayName}`);
    } catch (caught) {
      showError(caught);
    }
  }

  async function handleOpenResourcesDirectory(): Promise<void> {
    try {
      const result = await openResourcesDirectory();
      if (result) throw new Error(result);
    } catch (caught) {
      showError(caught);
    }
  }

  async function handleProjectChange(change: typeof openProject): Promise<void> {
    if (projectChanging) return;
    setProjectChanging(true);
    try {
      await saveQueue.current;
      const opened = await change();
      if (!opened) return;
      setRoleDraft(null);
      setInstructionDraft(null);
      setResourceTarget(null);
      setResources([]);
      setScanMessage("正在扫描工程资源…");
      setError(null);
      setSaveState("idle");
      applyConfig(opened);
      setView("overview");
      const [openedResources, nextTerminal, nextBarrage] = await Promise.all([
        scanResources(), getTerminalInfo(), getBarrageInfo()
      ]);
      setResources(openedResources);
      applyConfig(await synchronizeMediaDrivenDurations(opened, openedResources));
      setTerminalInfo(nextTerminal);
      setBarrageInfo(nextBarrage);
      setScanMessage(`已识别 ${openedResources.length} 个项目内资源`);
    } catch (caught) {
      showError(caught);
    } finally {
      setProjectChanging(false);
    }
  }

  function saveRole(role: RoleRecord): void {
    if (!config) return;
    const next = roles.some((item) => item.id === role.id)
      ? roles.map((item) => item.id === role.id ? role : item)
      : [...roles, role];
    queueSave({ ...config, roles: next }, () => saveProjectRoles(next));
    setRoleDraft(null);
  }

  function deleteRole(roleId: string): void {
    if (!config) return;
    const role = roles.find((item) => item.id === roleId);
    if (!role || !window.confirm(`确认删除岗位“${role.name}”及其全部指令？`)) return;
    const nextRoles = roles.filter((item) => item.id !== roleId);
    queueSave({ ...config, roles: nextRoles, instructions: instructions.filter((item) => item.roleId !== roleId) }, () => saveProjectRoles(nextRoles));
    setRoleDraft(null);
  }

  function saveInstruction(instruction: InstructionRecord): void {
    if (!config) return;
    const next = instructions.some((item) => item.id === instruction.id)
      ? instructions.map((item) => item.id === instruction.id ? instruction : item)
      : [...instructions, instruction];
    queueSave({ ...config, instructions: next }, () => saveProjectInstructions(next));
    setInstructionDraft(null);
  }

  function deleteInstruction(instructionId: string): void {
    if (!config || !window.confirm("确认删除这条岗位指令？")) return;
    const next = instructions.filter((item) => item.id !== instructionId);
    queueSave({ ...config, instructions: next }, () => saveProjectInstructions(next));
    setInstructionDraft(null);
  }

  async function showTerminalInfo(): Promise<void> {
    try {
      setTerminalInfo(await getTerminalInfo());
    } catch (caught) {
      showError(caught);
    }
  }

  if (!config || !selectedProgram) return <div className="runtime-loading">正在打开 Show 工程…</div>;

  return (
    <>
      <div className="mobile-only-terminal"><TerminalScreen /></div>
      <div className="editor-shell">
        <header className="editor-topbar">
          <Brand />
          <div className="show-identity"><strong>{config.manifest.name}</strong><span>{config.projectPath}</span></div>
          <div className="system-health"><span><i />{resources.length} 个资源</span><span><i />{roles.length} 个岗位</span><span>{saveState === "saving" ? "正在保存" : saveState === "error" ? "保存失败" : `Rev. ${config.configurationRevision}`}</span><button className="button ghost" onClick={() => setView("terminal")}><Smartphone size={16} />岗位终端</button></div>
        </header>
        <aside className="editor-sidebar" inert={projectChanging}>
          <nav>
            <span className="nav-section">筹备</span>
            {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
              <button key={id} className={view === id ? "active" : ""} onClick={() => setView(id)}><Icon size={17} /><span>{label}</span></button>
            ))}
            <span className="nav-section live">执行</span>
            <button className="runtime-launch" onClick={() => void openRuntimeWindow().catch(showError)}><MonitorPlay size={18} /><span>打开中控窗口</span><SquareArrowOutUpRight size={14} /></button>
          </nav>
          <div className="revision"><span>工程版本</span><strong>Rev. {config.configurationRevision}</strong></div>
        </aside>
        <main className="editor-main">
          {error && <div className="editor-error" role="alert"><AlertTriangle size={15} /><span>{error}</span><button className="icon-button" onClick={() => setError(null)} aria-label="关闭错误"><X size={15} /></button></div>}
          {view === "programs" && (
            <ProgramsView programs={programs} selectedProgram={selectedProgram} instructions={instructions} roles={roles} resources={resources} onSelect={setSelectedProgramId} onUpdate={updateProgram} onAdd={addProgram} onDelete={deleteProgram} onMove={moveProgram} onResource={setResourceTarget} onInstruction={setInstructionDraft} />
          )}
          {view === "overview" && <OverviewView config={config} resources={resources} changingProject={projectChanging} onCreate={() => void handleProjectChange(createProject)} onOpen={() => void handleProjectChange(openProject)} />}
          {view === "resources" && <ResourcesView config={config} resources={resources} message={scanMessage} onScan={() => void refreshResources()} onImport={() => void handleImport()} onOpenDirectory={() => void handleOpenResourcesDirectory()} />}
          {view === "roles" && <RolesView roles={roles} instructions={instructions} accessConfig={config.terminalAccessConfig} terminalInfo={terminalInfo} onAccessConfig={commitTerminalAccessConfig} onNew={() => setRoleDraft(createRoleDraft())} onSelect={setRoleDraft} />}
          {view === "barrage" && <BarrageSettingsViewV2 config={config} resources={resources} info={barrageInfo} relayInfo={relayInfo} onUpdate={commitBarrageConfig} />}
          {view === "preflight" && <PreflightView config={config} resources={resources} onRefresh={() => void refreshResources()} />}
          {view === "terminal" && <TerminalView terminalInfo={terminalInfo} barrageInfo={barrageInfo} onBack={() => setView("programs")} />}
        </main>
      </div>
      {roleDraft && <RoleDialog key={roleDraft.id} role={roleDraft} canDelete={roles.some((item) => item.id === roleDraft.id)} programs={programs} instructions={instructions.filter((item) => item.roleId === roleDraft.id)} terminalInfo={terminalInfo} onManageTerminal={() => void showTerminalInfo()} onClose={() => { setRoleDraft(null); setTerminalInfo(null); }} onSave={saveRole} onDelete={deleteRole} />}
      {instructionDraft && <InstructionDialog key={instructionDraft.id} instruction={instructionDraft} canDelete={instructions.some((item) => item.id === instructionDraft.id)} program={programs.find((item) => item.id === instructionDraft.programId) ?? selectedProgram} roles={roles} onClose={() => setInstructionDraft(null)} onSave={saveInstruction} onDelete={deleteInstruction} />}
      {resourceTarget && <ResourcePickerDialog target={resourceTarget} resources={resources} onClose={() => setResourceTarget(null)} onSelect={(resource) => { void bindResource(resourceTarget, resource); }} />}
    </>
  );
}

function createRoleDraft(): RoleRecord {
  return {
    id: crypto.randomUUID(),
    name: "新岗位",
    description: "",
    terminalVisibility: { currentTiming: true, nextProgram: true, instructions: true, mainOutputPreview: false }
  };
}

function createInstructionDraft(programId: string, roleId: string): InstructionRecord {
  return {
    id: crypto.randomUUID(),
    programId,
    roleId,
    triggerPhase: "PROGRAM_READY",
    priority: "NORMAL",
    summary: "",
    details: ""
  };
}

function resourcePatch(target: ResourceTarget, resource: ResourceRecord | null): Partial<RuntimeProgram> {
  if (target === "main") return { mainStageLabel: resource?.relativePath ?? "" };
  const secondaryKinds = {
    VIDEO: "VIDEO",
    IMAGE: "IMAGE",
    AUDIO: "AUDIO_COMPOSITION",
    TEXT: "TEXT",
    HTML_WIDGET: "HTML_WIDGET"
  } as const;
  const secondaryStageKind: RuntimeProgram["secondaryStageKind"] = resource ? secondaryKinds[resource.kind] : "TEXT";
  return { secondaryStageLabel: resource?.relativePath ?? "", secondaryStageKind };
}

function triggerLabel(value: InstructionRecord["triggerPhase"]): string {
  return { PREVIOUS_PROGRAM_ACTIVE: "上一节目运行时", PROGRAM_READY: "本节目准备时", PROGRAM_ACTIVE: "本节目运行时" }[value];
}

function programReference(programs: readonly RuntimeProgram[], programId: string): string {
  const index = programs.findIndex((program) => program.id === programId);
  return index < 0 ? "已删除节目" : `${String(index + 1).padStart(2, "0")} ${programs[index]!.name}`;
}

interface ProgramsViewProps {
  programs: readonly RuntimeProgram[];
  selectedProgram: RuntimeProgram;
  instructions: readonly InstructionRecord[];
  roles: readonly RoleRecord[];
  resources: readonly ResourceRecord[];
  onSelect(id: string): void;
  onUpdate(patch: Partial<RuntimeProgram>): void;
  onAdd(): void;
  onDelete(): void;
  onMove(direction: -1 | 1): void;
  onResource(target: ResourceTarget): void;
  onInstruction(instruction: InstructionRecord): void;
}

function ProgramsView({ programs, selectedProgram, instructions, roles, resources, onSelect, onUpdate, onAdd, onDelete, onMove, onResource, onInstruction }: ProgramsViewProps): React.JSX.Element {
  const selectedIndex = programs.findIndex((program) => program.id === selectedProgram.id);
  const programInstructions = instructions.filter((instruction) => instruction.programId === selectedProgram.id);
  const mainResource = resources.find((resource) => resource.relativePath === selectedProgram.mainStageLabel);
  const secondaryResource = resources.find((resource) => resource.relativePath === selectedProgram.secondaryStageLabel);
  return (
    <div className="programs-page">
      <PageHeader eyebrow="节目流程" title="按演出顺序组织节目" actions={<><span className="page-stat"><b>{programs.length}</b> 个节目</span><button className="button primary" onClick={onAdd}><ListMusic size={16} />添加节目</button></>} />
      <div className="program-workbench">
        <section className="program-rail" aria-label="节目列表">
          <div className="rail-heading"><strong>节目单</strong><span className="rail-actions"><button className="icon-button" title="节目上移" disabled={selectedIndex <= 0} onClick={() => onMove(-1)}><ChevronUp size={17} /></button><button className="icon-button" title="节目下移" disabled={selectedIndex >= programs.length - 1} onClick={() => onMove(1)}><ChevronDown size={17} /></button></span></div>
          <ol>
            {programs.map((program, index) => (
              <li key={program.id}>
                <button className={program.id === selectedProgram.id ? "selected" : ""} onClick={() => onSelect(program.id)}>
                  <span className="program-number">{String(index + 1).padStart(2, "0")}</span>
                  <span className="program-label"><b>{program.name}</b><small>{program.runMode === "MANUAL" ? "现场控制" : "媒体驱动"} · {program.category}</small></span>
                  <time>{formatDuration(program.expectedDurationMs)}</time>
                </button>
              </li>
            ))}
          </ol>
        </section>
        <section className="program-editor">
          <div className="program-title-row"><div><div className="program-heading"><span>{String(selectedIndex + 1).padStart(2, "0")}</span><h2>{selectedProgram.name}</h2></div><span className="mode-chip">{selectedProgram.runMode === "MANUAL" ? "现场控制" : "媒体驱动"}</span></div><button className="text-button danger" onClick={onDelete}>删除节目</button></div>
          <div className="field-grid">
            <label>节目名称<input value={selectedProgram.name} onChange={(event) => onUpdate({ name: event.target.value })} /></label>
            <label>节目分类<input value={selectedProgram.category} onChange={(event) => onUpdate({ category: event.target.value })} /></label>
            <label>运行方式<select value={selectedProgram.runMode} onChange={(event) => void onUpdate({ runMode: event.target.value as RuntimeProgram["runMode"] })}><option value="MANUAL">现场控制</option><option value="MEDIA_DRIVEN">媒体驱动</option></select></label>
            <label>{selectedProgram.runMode === "MEDIA_DRIVEN" ? "主媒体时长（秒）" : "预计时长（秒）"}<input type="number" min={MIN_PROGRAM_DURATION_MS / 1000} max={MAX_PROGRAM_DURATION_MS / 1000} step="1" disabled={selectedProgram.runMode === "MEDIA_DRIVEN"} value={selectedProgram.expectedDurationMs === null ? "" : Math.round(selectedProgram.expectedDurationMs / 1000)} placeholder={selectedProgram.runMode === "MEDIA_DRIVEN" ? "绑定主媒体后同步" : "开放"} onChange={(event) => void onUpdate({ expectedDurationMs: event.target.value === "" ? null : normalizeProgramDurationMs(Number(event.target.value) * 1000) })} /></label>
          </div>
          <EditorSection title="主屏输出" subtitle="独立舞台渲染端 · 准备时预载" action="更换资源" onAction={() => onResource("main")}>
            <ResourceRow kind={mainResource?.kind ?? "未配置"} name={mainResource?.displayName ?? "尚未绑定项目资源"} meta={mainResource?.relativePath ?? "从当前 Show 资源池选择"} status={mainResource ? "已绑定" : "待配置"} />
          </EditorSection>
          <EditorSection title="切换与开场" subtitle="READY 安全边界">
            <div className="transition-grid">
              <label>节目准备时<select value={selectedProgram.preStartBehavior} onChange={(event) => onUpdate({ preStartBehavior: event.target.value as RuntimeProgram["preStartBehavior"] })}><option value="BLACK">主屏黑场</option><option value="HOLD_PREVIOUS">保持上一画面</option><option value="POSTER">显示节目封面</option></select></label>
              <label>开始方式<select value={selectedProgram.startPolicy} onChange={(event) => onUpdate({ startPolicy: event.target.value as RuntimeProgram["startPolicy"] })}><option value="MANUAL">等待中控手动开始</option><option value="AUTO_ON_READY">准备完成后自动播放</option></select></label>
              <label>节目结束后<select value={selectedProgram.postEndBehavior} onChange={(event) => onUpdate({ postEndBehavior: event.target.value as RuntimeProgram["postEndBehavior"] })}><option value="BLACK">主屏黑场</option><option value="HOLD_LAST_FRAME">定格最后一帧</option><option value="KEEP_CONTENT">保持节目画面</option></select></label>
              <div className="transition-flow"><span>准备节目</span><ChevronRight size={14} /><b>{outputBehaviorLabel(selectedProgram.preStartBehavior)}</b><ChevronRight size={14} /><b>{selectedProgram.startPolicy === "MANUAL" ? "手动开始" : "自动播放"}</b><ChevronRight size={14} /><span>出画面并播放</span><ChevronRight size={14} /><b>{endBehaviorLabel(selectedProgram.postEndBehavior)}</b></div>
            </div>
          </EditorSection>
          <div className="paired-sections">
            <EditorSection title="舞台副屏" subtitle="独立资源 · 观众可见" action="更换资源" onAction={() => onResource("secondary")}>
              <ResourceRow kind={secondaryResource?.kind ?? "未配置"} name={secondaryResource?.displayName ?? "尚未绑定项目资源"} meta={secondaryResource?.relativePath ?? "从当前 Show 资源池选择"} status={secondaryResource ? "已绑定" : "待配置"} warm />
            </EditorSection>
            <EditorSection title="岗位指令" subtitle="工作人员内部信息" action="添加" actionDisabled={roles.length === 0} onAction={() => roles[0] && onInstruction(createInstructionDraft(selectedProgram.id, roles[0].id))}>
              {programInstructions.length === 0 && <p className="empty-state">暂无岗位指令{roles.length === 0 ? "，请先创建岗位" : ""}</p>}
              {programInstructions.map((instruction) => <button key={instruction.id} className="instruction-row" onClick={() => onInstruction(instruction)}><b>{roles.find((role) => role.id === instruction.roleId)?.name ?? "未知岗位"}</b><span>{instruction.summary || triggerLabel(instruction.triggerPhase)}</span><ChevronRight size={15} /></button>)}
            </EditorSection>
          </div>
        </section>
      </div>
    </div>
  );
}

function PageHeader({ eyebrow, title, actions }: { eyebrow: string; title: string; actions?: React.ReactNode }): React.JSX.Element {
  return <header className="page-header"><div><span>{eyebrow}</span><h1>{title}</h1></div>{actions && <div className="header-actions">{actions}</div>}</header>;
}

function EditorSection({ title, subtitle, action, actionDisabled = false, onAction, children }: { title: string; subtitle: string; action?: string; actionDisabled?: boolean; onAction?(): void; children: React.ReactNode }): React.JSX.Element {
  return <section className="editor-section"><div className="section-heading"><div><h3>{title}</h3><span>{subtitle}</span></div>{action && <button className="button secondary" disabled={actionDisabled} onClick={onAction}>{action}</button>}</div>{children}</section>;
}

function ResourceRow({ kind, name, meta, status, warm = false }: { kind: string; name: string; meta: string; status: string; warm?: boolean }): React.JSX.Element {
  return <div className="resource-row"><span className={warm ? "resource-kind warm" : "resource-kind"}>{kind}</span><div><b>{name}</b><small>{meta}</small></div><span className={status === "待配置" ? "resource-status amber" : "resource-status"}>{status === "待配置" ? <AlertTriangle size={14} /> : <Check size={14} />}{status}</span></div>;
}

type PreflightCheck = readonly [name: string, detail: string, pass: boolean];

function buildPreflight(config: ProjectConfig, resources: readonly ResourceRecord[]): readonly PreflightCheck[] {
  const resourcePaths = new Set(resources.map((resource) => resource.relativePath));
  const missingMain = config.programs.filter((program) => !program.mainStageLabel).length;
  const missingFiles = config.programs.flatMap((program) => [program.mainStageLabel, program.secondaryStageLabel]).filter((path) => path && !resourcePaths.has(path)).length;
  const mediaWithoutPrimary = config.programs.filter((program) => program.runMode === "MEDIA_DRIVEN" && (!program.mainStageLabel || !resourcePaths.has(program.mainStageLabel))).length;
  const duplicateHashes = resources.length - new Set(resources.map((resource) => resource.sha256)).size;
  const validRoleIds = new Set(config.roles.map((role) => role.id));
  const validProgramIds = new Set(config.programs.map((program) => program.id));
  const orphanInstructions = config.instructions.filter((instruction) => !validRoleIds.has(instruction.roleId) || !validProgramIds.has(instruction.programId)).length;
  return [
    ["节目流程", `${config.programs.length} 个节目，名称与顺序${config.programs.every((program) => program.name.trim()) ? "有效" : "需要补全"}`, config.programs.length > 0 && config.programs.every((program) => program.name.trim().length > 0)],
    ["资源索引", `${resources.length} 个项目内资源，${duplicateHashes} 组重复内容`, duplicateHashes === 0 && resources.every((resource) => resource.validationStatus !== "INVALID")],
    ["输出配置", missingMain === 0 && missingFiles === 0 ? "所有节目主屏资源均可解析" : `${missingMain} 个节目未配置主屏，${missingFiles} 个引用文件缺失`, missingMain === 0 && missingFiles === 0],
    ["媒体驱动", mediaWithoutPrimary === 0 ? "媒体驱动节目均有有效主媒体" : `${mediaWithoutPrimary} 个媒体驱动节目缺少有效主媒体`, mediaWithoutPrimary === 0],
    ["岗位指令", `${config.roles.length} 个岗位、${config.instructions.length} 条指令`, orphanInstructions === 0]
  ];
}

function OverviewView({ config, resources, changingProject, onCreate, onOpen }: {
  config: ProjectConfig;
  resources: readonly ResourceRecord[];
  changingProject: boolean;
  onCreate(): void;
  onOpen(): void;
}): React.JSX.Element {
  const checks = buildPreflight(config, resources);
  const pending = checks.filter((check) => !check[2]).length;
  const readiness = Math.round(((checks.length - pending) / checks.length) * 100);
  return <>
    <PageHeader eyebrow="工程概览" title={config.manifest.name} actions={<>
      <button className="button secondary" disabled={changingProject} onClick={onOpen}><FolderOpen size={16} />切换 Show</button>
      <button className="button primary" disabled={changingProject} onClick={onCreate}><FileInput size={16} />新建 .show</button>
    </>} />
    <div className="content-page">
      <div className="path-band"><FolderOpen size={17} /><span>当前工程</span><code>{config.projectPath}</code></div>
      <div className="metric-strip">
        <div><span>节目</span><b>{config.programs.length}</b></div>
        <div><span>资源</span><b>{resources.length}</b></div>
        <div><span>岗位</span><b>{config.roles.length}</b></div>
        <div><span>待处理</span><b className={pending ? "amber" : "good-text"}>{pending}</b></div>
      </div>
      <section className="plain-section">
        <h2>演出准备度</h2>
        <div className="progress"><i style={{ width: `${readiness}%` }} /></div>
        <p>{pending === 0 ? "当前工程已通过基础配置检查。" : `还有 ${pending} 类问题需要在进入正式 Runtime 前处理。`}</p>
      </section>
    </div>
  </>;
}

function ResourcesView({ config, resources, message, onScan, onImport, onOpenDirectory }: { config: ProjectConfig; resources: readonly ResourceRecord[]; message: string; onScan(): void; onImport(): void; onOpenDirectory(): void }): React.JSX.Element {
  return <><PageHeader eyebrow="资源池" title="Show 项目资源" actions={<><button className="button secondary" onClick={onScan}><RefreshCw size={15} />重新扫描</button><button className="button secondary" onClick={onOpenDirectory}><FolderOpen size={15} />打开资源目录</button><button className="button primary" onClick={onImport}><FileInput size={15} />导入资源</button></>} /><div className="content-page"><div className="path-band"><HardDrive size={17} /><span>资源目录</span><code>{config.projectPath}\resources</code><strong>{message}</strong></div>{resources.length === 0 ? <p className="empty-state">资源池为空。可将文件放入 resources 目录后重新扫描，或使用“导入资源”。</p> : <div className="data-table resources-table"><div className="table-head"><span>资源</span><span>项目内路径</span><span>引用节目</span><span>检查</span></div>{resources.map((resource) => { const references = config.programs.filter((program) => program.mainStageLabel === resource.relativePath || program.secondaryStageLabel === resource.relativePath).map((program) => program.name); return <div key={resource.id}><b>{resource.displayName}</b><code>{resource.relativePath}</code><span>{references.join("、") || "未引用"}</span><span className={resource.validationStatus === "INVALID" ? "amber" : "good-text"}>{resource.validationStatus === "VALID" ? "有效" : resource.validationStatus}</span></div>; })}</div>}</div></>;
}

function BarrageSettingsViewV2({ config, resources, info, relayInfo, onUpdate }: { config: ProjectConfig; resources: readonly ResourceRecord[]; info: Awaited<ReturnType<typeof getBarrageInfo>>; relayInfo: Awaited<ReturnType<typeof getRelayInfo>> | null; onUpdate(next: ProjectConfig["barrageConfig"]): void }): React.JSX.Element {
  const barrage = config.barrageConfig;
  const set = (patch: Partial<ProjectConfig["barrageConfig"]>): void => onUpdate({ ...barrage, ...patch });
  const htmlResources = resources.filter((resource) => resource.kind === "HTML_WIDGET");
  const relayStatus = relayInfo?.status === "CONNECTED" ? "已连接" : relayInfo?.configured ? "未连接" : "未配置";
  return <><PageHeader eyebrow="弹幕设置" title="消息来源与大屏图层" actions={<span className="save-hint">{barrage.internalServiceEnabled ? info ? "内网服务已启动" : "内网服务启动中" : "内网服务未开启"}</span>} /><div className="content-page barrage-settings"><label className="barrage-service-toggle"><input type="checkbox" checked={barrage.internalServiceEnabled} onChange={(event) => set({ internalServiceEnabled: event.target.checked })} /><span><b>开启 ShowOS 内网弹幕服务</b><small>关闭时不监听观众端口，HTML 弹幕图层仍可独立使用。</small></span></label>{barrage.internalServiceEnabled && <div className="barrage-join-panel"><div><span>观众访问地址</span><code>{info?.audienceUrl ?? "服务启动后显示"}</code></div><div><span>加入码</span><strong>{info?.joinCode ?? "—"}</strong></div><p>同一局域网内的手机或电脑打开此地址即可发送弹幕。</p></div>}<div className="field-grid three barrage-layer-settings"><label>显示方式<select value={barrage.layerMode} onChange={(event) => set({ layerMode: event.target.value as ProjectConfig["barrageConfig"]["layerMode"] })}><option value="NATIVE">ShowOS 原生弹幕</option><option value="HTML">HTML 弹幕图层</option></select></label><label>显示目标<select value={barrage.outputTarget} onChange={(event) => set({ outputTarget: event.target.value as ProjectConfig["barrageConfig"]["outputTarget"] })}><option value="MAIN">主舞台</option><option value="SECONDARY">舞台副屏</option><option value="BOTH">主舞台和副屏</option></select></label>{barrage.layerMode === "HTML" && <label>HTML 图层资源<select value={barrage.htmlLayerPath} onChange={(event) => set({ htmlLayerPath: event.target.value })}><option value="">请选择资源</option>{htmlResources.map((resource) => <option key={resource.id} value={resource.relativePath}>{resource.displayName}</option>)}</select></label>}</div>{barrage.layerMode === "NATIVE" && <><div className="field-grid three"><label>最大长度（字）<input type="number" min="1" max="200" value={barrage.maxLength} onChange={(event) => set({ maxLength: Number(event.target.value) })} /></label><label>发送间隔（秒）<input type="number" min="0" max="60" step="0.5" value={barrage.cooldownMs / 1000} onChange={(event) => set({ cooldownMs: Number(event.target.value) * 1000 })} /></label><label>字号（像素）<input type="number" min="16" max="96" value={barrage.fontSizePx} onChange={(event) => set({ fontSizePx: Number(event.target.value) })} /></label></div><div className="field-grid three"><label>透明度（%）<input type="number" min="10" max="100" value={Math.round(barrage.opacity * 100)} onChange={(event) => set({ opacity: Number(event.target.value) / 100 })} /></label><label>滚动时间（秒）<input type="number" min="3" max="30" value={barrage.speedSeconds} onChange={(event) => set({ speedSeconds: Number(event.target.value) })} /></label><label className="barrage-anonymous"><input type="checkbox" checked={barrage.allowAnonymous} onChange={(event) => set({ allowAnonymous: event.target.checked })} />允许匿名昵称</label></div><label className="barrage-blocked-words">屏蔽词（每行一个）<textarea value={barrage.blockedWords.join("\n")} onChange={(event) => set({ blockedWords: event.target.value.split(/\r?\n/) })} /></label></>}<section className={`relay-status-panel ${relayInfo?.status === "CONNECTED" ? "connected" : "idle"}`}><div className="relay-status-heading"><span className="relay-status-dot" /><strong>公网转发</strong><b>{relayStatus}</b></div><p>公网来源与 HTML 图层互不冲突；HTML 图层由其内部服务自行接收消息。</p></section></div></>;
}

function RolesView({ roles, instructions, accessConfig, terminalInfo, onAccessConfig, onNew, onSelect }: { roles: readonly RoleRecord[]; instructions: readonly InstructionRecord[]; accessConfig: ProjectConfig["terminalAccessConfig"]; terminalInfo: Awaited<ReturnType<typeof getTerminalInfo>>; onAccessConfig(config: ProjectConfig["terminalAccessConfig"]): void; onNew(): void; onSelect(role: RoleRecord): void }): React.JSX.Element {
  const [fixedCode, setFixedCode] = useState(accessConfig.fixedJoinCode ?? "");
  useEffect(() => setFixedCode(accessConfig.fixedJoinCode ?? ""), [accessConfig.fixedJoinCode]);
  const normalizedCode = fixedCode.trim().toUpperCase();
  return <><PageHeader eyebrow="岗位与指令" title="各岗位只看需要的信息" actions={<button className="button primary" onClick={onNew}><Users size={16} />新建岗位</button>} /><div className="content-page"><section className="role-access-settings"><div><span>岗位终端接入</span><code>{terminalInfo?.url ?? "服务未启动"}</code><strong>当前加入码 {terminalInfo?.joinCode ?? "—"}</strong></div><label>加入码方式<select value={accessConfig.mode} onChange={(event) => onAccessConfig(event.target.value === "RANDOM" ? { mode: "RANDOM", fixedJoinCode: null } : { mode: "FIXED", fixedJoinCode: /^[A-Z0-9]{6}$/.test(normalizedCode) ? normalizedCode : "STAGE1" })}><option value="RANDOM">每次启动随机</option><option value="FIXED">固定到本 Show</option></select></label>{accessConfig.mode === "FIXED" && <label>固定加入码<input maxLength={6} value={fixedCode} onChange={(event) => setFixedCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} /></label>}{accessConfig.mode === "FIXED" && <button className="button secondary" disabled={!/^[A-Z0-9]{6}$/.test(normalizedCode) || normalizedCode === accessConfig.fixedJoinCode} onClick={() => onAccessConfig({ mode: "FIXED", fixedJoinCode: normalizedCode })}><RefreshCw size={15} />应用加入码</button>}</section>{roles.length === 0 ? <p className="empty-state">尚未创建岗位。</p> : <div className="role-grid">{roles.map((role) => <button key={role.id} onClick={() => onSelect(role)}><span className="role-icon"><Users size={18} /></span><b>{role.name}</b><span>{role.description || "未填写岗位说明"}</span><small>{instructions.filter((instruction) => instruction.roleId === role.id).length} 条指令</small></button>)}</div>}</div></>;
}

function PreflightView({ config, resources, onRefresh }: { config: ProjectConfig; resources: readonly ResourceRecord[]; onRefresh(): void }): React.JSX.Element {
  const checks = buildPreflight(config, resources);
  return <><PageHeader eyebrow="演出检查" title="正式运行前确认关键条件" actions={<button className="button primary" onClick={onRefresh}><ScanSearch size={16} />重新检查</button>} /><div className="content-page"><div className="check-list">{checks.map(([name, detail, pass]) => <div key={name}><span className={pass ? "check-icon pass" : "check-icon warn"}>{pass ? <Check size={18} /> : <AlertTriangle size={18} />}</span><b>{name}</b><span>{detail}</span><strong className={pass ? "good-text" : "amber"}>{pass ? "通过" : "需处理"}</strong></div>)}</div></div></>;
}

function TerminalView({ terminalInfo, barrageInfo, onBack }: { terminalInfo: Awaited<ReturnType<typeof getTerminalInfo>>; barrageInfo: Awaited<ReturnType<typeof getBarrageInfo>>; onBack(): void }): React.JSX.Element {
  const [copied, setCopied] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  async function handleCopy(key: string, value: string): Promise<void> {
    try {
      await copyText(value);
      setCopied(key);
      setCopyError(null);
      window.setTimeout(() => setCopied((current) => current === key ? null : current), 1_500);
    } catch (caught) {
      setCopyError(caught instanceof Error ? caught.message : "复制失败");
    }
  }
  return <><PageHeader eyebrow="终端接入" title="分别发送地址与加入码" actions={<button className="button secondary" onClick={onBack}><X size={15} />返回工程</button>} /><div className="content-page terminal-access-page"><div className="terminal-access-grid"><section className="access-panel"><div className="access-panel-heading"><span><Smartphone size={17} /></span><div><strong>岗位终端</strong><small>工作人员选择岗位后查看节目与指令</small></div><b>{terminalInfo ? "已启动" : "未启动"}</b></div><AccessValue label="访问地址" value={terminalInfo?.url ?? "服务未启动"} disabled={!terminalInfo} copied={copied === "terminal-url"} onCopy={() => terminalInfo && void handleCopy("terminal-url", terminalInfo.url)} /><AccessValue label="岗位终端加入码" value={terminalInfo?.joinCode ?? "—"} code disabled={!terminalInfo} copied={copied === "terminal-code"} onCopy={() => terminalInfo && void handleCopy("terminal-code", terminalInfo.joinCode)} /></section><section className="access-panel"><div className="access-panel-heading"><span className="warm"><MessageCircle size={17} /></span><div><strong>观众弹幕</strong><small>观众发送消息，中控决定是否上屏</small></div><b>{barrageInfo ? "已启动" : "未启动"}</b></div><AccessValue label="访问地址" value={barrageInfo?.url ?? "服务未启动"} disabled={!barrageInfo} copied={copied === "barrage-url"} onCopy={() => barrageInfo && void handleCopy("barrage-url", barrageInfo.url)} /><AccessValue label="弹幕加入码" value={barrageInfo?.joinCode ?? "—"} code disabled={!barrageInfo} copied={copied === "barrage-code"} onCopy={() => barrageInfo && void handleCopy("barrage-code", barrageInfo.joinCode)} />{barrageInfo && <button className="button secondary full-link-copy" onClick={() => void handleCopy("barrage-full", barrageInfo.audienceUrl)}>{copied === "barrage-full" ? <Check size={15} /> : <Copy size={15} />}{copied === "barrage-full" ? "完整链接已复制" : "复制带加入码的完整链接"}</button>}</section></div>{copyError && <div className="editor-error" role="alert"><AlertTriangle size={15} />{copyError}</div>}<section className="terminal-preview-section"><div><span>岗位终端预览</span><strong>节目序号、计时和预计开始时间</strong><small>实际手机通过上方岗位终端地址进入。</small></div><div className="phone-frame"><TerminalScreen /></div></section></div></>;
}

function AccessValue({ label, value, code = false, disabled, copied, onCopy }: { label: string; value: string; code?: boolean; disabled: boolean; copied: boolean; onCopy(): void }): React.JSX.Element {
  return <div className={`access-value ${code ? "code" : ""}`}><div><span>{label}</span>{code ? <strong>{value}</strong> : <code>{value}</code>}</div><button className="icon-button" disabled={disabled} onClick={onCopy} title={`复制${label}`} aria-label={`复制${label}`}>{copied ? <Check size={16} /> : <Copy size={16} />}</button></div>;
}

function TerminalScreen(): React.JSX.Element {
  const [snapshot, setSnapshot] = useState<RuntimeSnapshot | null>(null);
  const [clockNow, setClockNow] = useState(() => Date.now());
  const [queryProgramId, setQueryProgramId] = useState("");
  useEffect(() => {
    void getRuntimeSnapshot().then(setSnapshot);
    return subscribeRuntime(setSnapshot);
  }, []);
  useEffect(() => {
    if (snapshot?.state.programStatus !== "PLAYING") return;
    const timer = window.setInterval(() => setClockNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [snapshot?.state.programStatus]);
  useEffect(() => setClockNow(Date.now()), [snapshot?.revision]);
  useEffect(() => {
    if (!snapshot) return;
    setQueryProgramId((current) => snapshot.programs.some((program) => program.id === current) ? current : (getNextProgram(snapshot)?.id ?? getCurrentProgram(snapshot).id));
  }, [snapshot]);
  if (!snapshot) return <div className="terminal-screen"><main>正在同步 Runtime…</main></div>;
  const current = getCurrentProgram(snapshot);
  const next = getNextProgram(snapshot);
  const elapsedMs = getRuntimeElapsedMs(snapshot, clockNow);
  const estimatedDurationMs = getProgramEstimatedDurationMs(current);
  const remainingMs = Math.max(0, estimatedDurationMs - elapsedMs);
  const overtimeMs = Math.max(0, elapsedMs - estimatedDurationMs);
  const progress = Math.min((elapsedMs / estimatedDurationMs) * 100, 100);
  const stateLabel = { IDLE: "等待准备", READY: "已准备，等待中控开始", PLAYING: "节目进行中", PAUSED: "节目已暂停", ENDED: "节目已结束" }[snapshot.state.programStatus];
  const queriedIndex = snapshot.programs.findIndex((program) => program.id === queryProgramId);
  const queryEstimate = formatProgramStartEstimate(snapshot, queriedIndex, clockNow, stateLabel).replace(" · ", " ");
  return <div className="terminal-screen"><header><Brand /><span className="sync"><i />已同步</span></header><main><span className="terminal-kicker">当前节目 {String(snapshot.state.currentProgramIndex + 1).padStart(2, "0")} / {String(snapshot.programs.length).padStart(2, "0")}</span><div className="terminal-program-heading"><span>{String(snapshot.state.currentProgramIndex + 1).padStart(2, "0")}</span><h1>{current.name}</h1></div><time>{formatDuration(elapsedMs)}</time><div className="terminal-progress"><i style={{ width: `${progress}%` }} /></div><strong className="terminal-remaining">{overtimeMs > 0 ? `已超时 ${formatDuration(overtimeMs)}` : `${current.expectedDurationMs === null ? "估计剩余" : "剩余"} ${formatDuration(remainingMs)}`}</strong><section className="terminal-prompt"><span>当前状态</span><b>{stateLabel}</b></section><section className="terminal-program-query"><label>查询节目预计开始时间<select value={queryProgramId} onChange={(event) => setQueryProgramId(event.target.value)}>{snapshot.programs.map((program, index) => <option key={program.id} value={program.id}>{String(index + 1).padStart(2, "0")} {program.name}</option>)}</select></label><strong>{queryEstimate}</strong><small>根据当前进度和各节目预计时长计算</small></section><section className="terminal-next"><span>下一节目</span><b>{next ? `${String(snapshot.state.currentProgramIndex + 2).padStart(2, "0")} ${next.name}` : "演出结束"}</b><small>{next ? formatNextProgramDuration(next) : "没有后续节目"}</small></section></main><footer><span>{snapshot.showName}</span><span>Rev. {snapshot.revision}</span></footer></div>;
}

function formatProgramStartEstimate(snapshot: RuntimeSnapshot, programIndex: number, nowMs: number, currentStateLabel: string): string {
  const currentIndex = snapshot.state.currentProgramIndex;
  const program = snapshot.programs[programIndex];
  if (!program) return "请选择节目";
  const prefix = `${String(programIndex + 1).padStart(2, "0")} · ${program.name} · `;
  if (programIndex < currentIndex) return `${prefix}已结束`;
  if (programIndex === currentIndex) return `${prefix}${currentStateLabel}`;
  let waitMs = Math.max(0, getProgramEstimatedDurationMs(snapshot.programs[currentIndex]!) - getRuntimeElapsedMs(snapshot, nowMs));
  for (let index = currentIndex + 1; index < programIndex; index += 1) waitMs += getProgramEstimatedDurationMs(snapshot.programs[index]!);
  const time = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(nowMs + waitMs));
  const assumption = snapshot.state.programStatus === "PLAYING" ? "预计" : "若现在继续，预计";
  return `${prefix}${assumption} ${time}（约 ${Math.ceil(waitMs / 60_000)} 分钟后）`;
}

function RoleDialog({ role, canDelete, programs, instructions, terminalInfo, onManageTerminal, onClose, onSave, onDelete }: { role: RoleRecord; canDelete: boolean; programs: readonly RuntimeProgram[]; instructions: readonly InstructionRecord[]; terminalInfo: Awaited<ReturnType<typeof getTerminalInfo>>; onManageTerminal(): void; onClose(): void; onSave(role: RoleRecord): void; onDelete(roleId: string): void }): React.JSX.Element {
  const [draft, setDraft] = useState(role);
  const setVisibility = (key: keyof RoleRecord["terminalVisibility"], value: boolean): void => setDraft((current) => ({ ...current, terminalVisibility: { ...current.terminalVisibility, [key]: value } }));
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose(); }}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="role-title"><header><div><span>岗位设置</span><h2 id="role-title">{draft.name || "未命名岗位"}</h2></div><button className="icon-button" onClick={onClose} aria-label="关闭"><X size={20} /></button></header><div className="modal-body"><div className="field-grid two"><label>岗位名称<input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label><label>岗位说明<input value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label></div><fieldset><legend>岗位终端显示</legend><label><input type="checkbox" checked={draft.terminalVisibility.currentTiming} onChange={(event) => setVisibility("currentTiming", event.target.checked)} />当前节目与计时</label><label><input type="checkbox" checked={draft.terminalVisibility.nextProgram} onChange={(event) => setVisibility("nextProgram", event.target.checked)} />下一节目</label><label><input type="checkbox" checked={draft.terminalVisibility.instructions} onChange={(event) => setVisibility("instructions", event.target.checked)} />本岗位指令</label><label><input type="checkbox" checked={draft.terminalVisibility.mainOutputPreview} onChange={(event) => setVisibility("mainOutputPreview", event.target.checked)} />主屏输出缩略图</label></fieldset><div className="device-line"><span><i />岗位终端服务</span><b>{terminalInfo ? "已启动" : "未读取"}</b><button className="button secondary" onClick={onManageTerminal}>连接信息</button></div>{terminalInfo && <div className="terminal-info"><span>本机地址</span><code>{terminalInfo.url}</code><span>加入码</span><strong>{terminalInfo.joinCode}</strong></div>}<div className="data-table role-summary"><div className="table-head"><span>节目</span><span>提示时机</span><span>指令</span></div>{instructions.length === 0 ? <div><span>暂无指令</span><span>—</span><span>—</span></div> : instructions.map((instruction) => <div key={instruction.id}><b>{programReference(programs, instruction.programId)}</b><span>{triggerLabel(instruction.triggerPhase)}</span><span>{instruction.summary}</span></div>)}</div></div><footer><button className="text-button danger" disabled={!canDelete} onClick={() => onDelete(draft.id)}>删除岗位</button><span /><button className="button secondary" onClick={onClose}>取消</button><button className="button primary" disabled={!draft.name.trim()} onClick={() => onSave({ ...draft, name: draft.name.trim(), description: draft.description.trim() })}>保存</button></footer></section></div>;
}

function InstructionDialog({ instruction, canDelete, program, roles, onClose, onSave, onDelete }: { instruction: InstructionRecord; canDelete: boolean; program: RuntimeProgram; roles: readonly RoleRecord[]; onClose(): void; onSave(instruction: InstructionRecord): void; onDelete(instructionId: string): void }): React.JSX.Element {
  const [draft, setDraft] = useState(instruction);
  const roleName = roles.find((role) => role.id === draft.roleId)?.name ?? "未选择岗位";
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose(); }}><section className="modal instruction-modal" role="dialog" aria-modal="true" aria-labelledby="instruction-title"><header><div><span>岗位指令</span><h2 id="instruction-title">{program.name}</h2></div><button className="icon-button" onClick={onClose} aria-label="关闭"><X size={20} /></button></header><div className="modal-body">{roles.length === 0 ? <p className="empty-state">请先创建岗位，再添加岗位指令。</p> : <><div className="field-grid three"><label>接收岗位<select value={draft.roleId} onChange={(event) => setDraft({ ...draft, roleId: event.target.value })}>{roles.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}</select></label><label>提示时机<select value={draft.triggerPhase} onChange={(event) => setDraft({ ...draft, triggerPhase: event.target.value as InstructionRecord["triggerPhase"] })}><option value="PREVIOUS_PROGRAM_ACTIVE">上一节目运行时</option><option value="PROGRAM_READY">本节目准备时</option><option value="PROGRAM_ACTIVE">本节目运行时</option></select></label><label>优先级<select value={draft.priority} onChange={(event) => setDraft({ ...draft, priority: event.target.value as InstructionRecord["priority"] })}><option value="NORMAL">普通</option><option value="IMPORTANT">重要</option><option value="URGENT">紧急</option></select></label></div><label>终端短提示<input value={draft.summary} onChange={(event) => setDraft({ ...draft, summary: event.target.value })} /></label><label>详细内容<textarea value={draft.details} onChange={(event) => setDraft({ ...draft, details: event.target.value })} /></label><div className="instruction-preview"><span>{roleName}终端 · {triggerLabel(draft.triggerPhase)}</span><b>{draft.summary || "尚未填写短提示"}</b><small>当前节目：{program.name}</small></div></>}</div><footer><button className="text-button danger" disabled={!canDelete} onClick={() => onDelete(draft.id)}>删除指令</button><span /><button className="button secondary" onClick={onClose}>取消</button><button className="button primary" disabled={!draft.roleId || !draft.summary.trim()} onClick={() => onSave({ ...draft, summary: draft.summary.trim(), details: draft.details.trim() })}>保存</button></footer></section></div>;
}

function ResourcePickerDialog({ target, resources, onClose, onSelect }: { target: ResourceTarget; resources: readonly ResourceRecord[]; onClose(): void; onSelect(resource: ResourceRecord | null): void }): React.JSX.Element {
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose(); }}><section className="modal resource-picker" role="dialog" aria-modal="true" aria-labelledby="resource-picker-title"><header><div><span>{target === "main" ? "主屏输出" : "舞台副屏"}</span><h2 id="resource-picker-title">选择项目资源</h2></div><button className="icon-button" onClick={onClose} aria-label="关闭"><X size={20} /></button></header><div className="modal-body">{resources.length === 0 ? <p className="empty-state">资源池为空，请先导入资源。</p> : <div className="resource-picker-list">{resources.map((resource) => <button key={resource.id} onClick={() => onSelect(resource)}><span className="resource-kind">{resource.kind}</span><b>{resource.displayName}</b><code>{resource.relativePath}</code><ChevronRight size={16} /></button>)}</div>}</div><footer><button className="text-button danger" onClick={() => onSelect(null)}>清除绑定</button><span /><button className="button secondary" onClick={onClose}>取消</button></footer></section></div>;
}

function getApplicableRuntimeInstructions(snapshot: RuntimeSnapshot, config: ProjectConfig | null): Array<{ instruction: InstructionRecord; roleName: string; programNumber: number; programName: string }> {
  if (!config || config.configurationRevision !== snapshot.configurationRevision) return [];
  const priorityOrder: Record<InstructionRecord["priority"], number> = { URGENT: 0, IMPORTANT: 1, NORMAL: 2 };
  const currentIndex = snapshot.state.currentProgramIndex;
  const active = snapshot.state.programStatus === "PLAYING" || snapshot.state.programStatus === "PAUSED";
  return config.instructions.flatMap((instruction) => {
    const programIndex = snapshot.programs.findIndex((program) => program.id === instruction.programId);
    const applies = instruction.triggerPhase === "PROGRAM_READY"
      ? programIndex === currentIndex && snapshot.state.programStatus === "READY"
      : instruction.triggerPhase === "PROGRAM_ACTIVE"
        ? programIndex === currentIndex && active
        : programIndex === currentIndex + 1 && active;
    if (!applies) return [];
    const role = config.roles.find((item) => item.id === instruction.roleId);
    const program = snapshot.programs[programIndex];
    return role && program ? [{ instruction, roleName: role.name, programNumber: programIndex + 1, programName: program.name }] : [];
  }).sort((left, right) => priorityOrder[left.instruction.priority] - priorityOrder[right.instruction.priority]);
}

function RuntimeApp(): React.JSX.Element {
  const [snapshot, setSnapshot] = useState<RuntimeSnapshot | null>(null);
  const [barrage, setBarrage] = useState<BarrageSnapshot | null>(null);
  const [projectConfig, setProjectConfig] = useState<ProjectConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [clockNow, setClockNow] = useState(() => Date.now());

  useEffect(() => {
    void getRuntimeSnapshot().then(setSnapshot);
    return subscribeRuntime(setSnapshot);
  }, []);

  useEffect(() => {
    void getBarrageSnapshot().then(setBarrage);
    return subscribeBarrage(setBarrage);
  }, []);

  useEffect(() => {
    let active = true;
    const refreshRevision = (): void => {
      void getProjectConfig().then((config) => {
        if (active) setProjectConfig(config);
      }).catch(() => undefined);
    };
    refreshRevision();
    const timer = window.setInterval(refreshRevision, 1_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (snapshot?.state.programStatus !== "PLAYING") return;
    const timer = window.setInterval(() => setClockNow(Date.now()), 100);
    return () => window.clearInterval(timer);
  }, [snapshot?.state.programStatus]);

  useEffect(() => setClockNow(Date.now()), [snapshot?.revision]);

  async function command(commandValue: RuntimeCommand): Promise<void> {
    try {
      setError(null);
      setSnapshot(await dispatchRuntimeCommand(commandValue));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Runtime 命令失败");
    }
  }

  async function showOutput(target: "main" | "secondary"): Promise<void> {
    try {
      setError(null);
      await openOutputWindow(target);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "输出窗口打开失败");
    }
  }

  async function loadLatestConfiguration(): Promise<void> {
    try {
      setError(null);
      const nextSnapshot = await syncRuntimeConfiguration();
      setSnapshot(nextSnapshot);
      setProjectConfig(await getProjectConfig());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "载入最新配置失败");
    }
  }

  async function barrageCommand(commandValue: Parameters<typeof dispatchBarrageCommand>[0]): Promise<void> {
    try {
      setError(null);
      setBarrage(await dispatchBarrageCommand(commandValue));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "弹幕控制失败");
    }
  }

  if (!snapshot) return <div className="runtime-loading">正在连接 Runtime...</div>;
  const current = getCurrentProgram(snapshot);
  const next = getNextProgram(snapshot);
  const status = snapshot.state.programStatus;
  const projectConfigurationRevision = projectConfig?.configurationRevision ?? null;
  const configurationPending = projectConfigurationRevision !== null && projectConfigurationRevision !== snapshot.configurationRevision;
  const applicableInstructions = getApplicableRuntimeInstructions(snapshot, projectConfig);
  const canLoadConfiguration = status === "READY" || status === "ENDED";
  const isBlack = (status === "READY" && current.preStartBehavior === "BLACK") || (status === "ENDED" && current.postEndBehavior === "BLACK") || (status === "PAUSED" && snapshot.state.pauseScreen === "BLACK");
  const clockOffset = getRuntimeElapsedMs(snapshot, clockNow);
  const elapsedSeconds = Math.floor(clockOffset / 1000);
  const tenths = Math.floor((clockOffset % 1000) / 100);
  const clockText = `${String(Math.floor(elapsedSeconds / 60)).padStart(2, "0")}:${String(elapsedSeconds % 60).padStart(2, "0")}.${tenths}`;
  const estimatedDurationMs = getProgramEstimatedDurationMs(current);
  const progress = Math.min((clockOffset / estimatedDurationMs) * 100, 100);
  const remainingMs = Math.max(0, estimatedDurationMs - clockOffset);
  const overtimeMs = Math.max(0, clockOffset - estimatedDurationMs);
  const remainingLabel = overtimeMs > 0
    ? `已超时 ${formatDuration(overtimeMs)}`
    : `${current.expectedDurationMs === null ? "估计剩余" : "剩余"} ${formatDuration(remainingMs)}`;
  const stateLabel = { IDLE: "待机", READY: "准备 · 主屏黑场", PLAYING: "运行中 · 主屏输出", PAUSED: "已暂停", ENDED: "已结束 · 主屏黑场" }[status];

  return <div className="runtime-shell">
    <header className="runtime-topbar">
      <div><span className="rehearsal-chip">彩排运行</span><strong>{snapshot.showName}</strong></div>
      <div className="runtime-output-actions"><button onClick={() => void showOutput("main")}><MonitorPlay size={15} />打开主舞台大屏</button><button onClick={() => void showOutput("secondary")}><MonitorPlay size={15} />打开舞台副屏</button><span className="output-shortcut">大屏 F11 全屏 · Esc 退出</span><span><i />岗位终端同步</span></div>
    </header>
    <div className="runtime-grid">
      <aside className="runtime-queue">
        <div className="runtime-panel-heading"><span>节目队列</span><b>{String(snapshot.state.currentProgramIndex + 1).padStart(2, "0")} / {String(snapshot.programs.length).padStart(2, "0")}</b></div>
        {snapshot.programs.map((program, index) => <div key={program.id} className={`runtime-queue-row ${index < snapshot.state.currentProgramIndex ? "done" : ""} ${index === snapshot.state.currentProgramIndex ? "current" : ""}`}><small>{String(index + 1).padStart(2, "0")} {index < snapshot.state.currentProgramIndex ? "已结束" : index === snapshot.state.currentProgramIndex ? stateLabel : index === snapshot.state.currentProgramIndex + 1 ? "下一节目" : "后续"}</small><b>{program.name}</b><time>{formatProgramDuration(program)}</time></div>)}
      </aside>
      <main className="runtime-control">
        <div className="runtime-now"><span>{current.runMode === "MANUAL" ? "现场控制" : "媒体驱动"}</span><strong>{stateLabel}</strong></div>
        <div className="runtime-program-heading"><span>{String(snapshot.state.currentProgramIndex + 1).padStart(2, "0")}</span><h1>{current.name}</h1></div>
        <time className="runtime-clock">{clockText}</time>
        <div className="runtime-progress"><i style={{ width: `${progress}%` }} /></div>
        <div className="runtime-time-summary"><span>{current.expectedDurationMs === null ? `估计时长 ${formatDuration(estimatedDurationMs)}` : `计划时长 ${formatDuration(estimatedDurationMs)}`}</span><strong className={overtimeMs > 0 ? "overtime" : ""}>{remainingLabel}</strong></div>
        <label className="runtime-pause-screen">暂停画面
          <select value={snapshot.state.pauseScreen ?? "FREEZE"} onChange={(event) => void command({ type: "SET_PAUSE_SCREEN", mode: event.target.value as PauseScreen })}>
            <option value="FREEZE">保持上一帧</option><option value="BLACK">黑屏</option>
          </select>
        </label>
        {isProgramVideo(current.mainStageLabel) && <VideoProgress key={current.id + ":" + (snapshot.state.playbackEpoch ?? 0)}
          path={current.mainStageLabel} snapshot={snapshot} now={clockNow}
          onSeek={(positionMs) => void command({ type: "SEEK_PROGRAM_MEDIA", programId: current.id, positionMs })} />}
        {barrage && <div className={`runtime-barrage-bar ${barrage.config.layerMode === "HTML" ? "html-mode" : ""}`}><div><span>{barrage.config.layerMode === "HTML" ? "HTML 弹幕图层" : `ShowOS 原生弹幕 · ${[barrage.config.internalServiceEnabled ? "内网" : "", barrage.config.bilibiliEnabled ? "B站" : "", barrage.config.napCatEnabled ? "QQ群" : ""].filter(Boolean).join(" + ") || "无来源"}`}</span><strong className={barrage.displayEnabled ? "barrage-on" : ""}>{barrage.config.layerMode === "HTML" && !barrage.config.htmlLayerPath ? "未选择图层资源" : barrage.displayEnabled ? "显示中" : "隐藏"}</strong></div><button className="button runtime-secondary" disabled={barrage.config.layerMode === "HTML" && !barrage.config.htmlLayerPath} onClick={() => void barrageCommand({ type: barrage.displayEnabled ? "HIDE" : "SHOW" })}>{barrage.displayEnabled ? "隐藏弹幕" : "显示弹幕"}</button>{barrage.config.layerMode === "NATIVE" && <><button className="button runtime-secondary" onClick={() => void barrageCommand({ type: "CLEAR" })}>清屏</button><label>字号<input type="range" min="16" max="96" value={barrage.config.fontSizePx} onChange={(event) => void barrageCommand({ type: "UPDATE_VISUALS", fontSizePx: Number(event.target.value), opacity: barrage.config.opacity, speedSeconds: barrage.config.speedSeconds })} /></label><label>透明度<input type="range" min="10" max="100" value={Math.round(barrage.config.opacity * 100)} onChange={(event) => void barrageCommand({ type: "UPDATE_VISUALS", fontSizePx: barrage.config.fontSizePx, opacity: Number(event.target.value) / 100, speedSeconds: barrage.config.speedSeconds })} /></label></>}</div>}
        {configurationPending && <div className="runtime-config-pending"><div><strong>工程有待载入更新</strong><span>当前 Runtime 配置 Rev. {snapshot.configurationRevision}，工程配置 Rev. {projectConfigurationRevision}。{canLoadConfiguration ? "可在当前安全状态载入。" : "当前节目结束后才能载入。"}</span></div><button className="button runtime-secondary" disabled={!canLoadConfiguration} onClick={() => void loadLatestConfiguration()}><RefreshCw size={15} />载入最新配置</button></div>}
        {error && <div className="runtime-error">{error}</div>}
        <div className="runtime-buttons">{status === "ENDED" ? <button className="control primary" onClick={() => void command({ type: "PREPARE_PROGRAM", programIndex: snapshot.state.currentProgramIndex })}><RotateCcw size={19} />重新准备本节目</button> : <button className="control primary" disabled={status !== "READY"} onClick={() => void command({ type: "START_PROGRAM" })}><Play size={19} />开始并出画面</button>}{status === "PAUSED" ? <button className="control" onClick={() => void command({ type: "RESUME_PROGRAM" })}><Play size={19} />继续</button> : <button className="control" disabled={status !== "PLAYING"} onClick={() => void command({ type: "PAUSE_PROGRAM" })}><Pause size={19} />暂停</button>}<button className="control" disabled={status !== "PLAYING" && status !== "PAUSED"} onClick={() => void command({ type: "END_PROGRAM" })}><CircleStop size={19} />手动结束</button></div>
        <div className="runtime-next"><div><span>下一节目</span><b>{next ? `${String(snapshot.state.currentProgramIndex + 2).padStart(2, "0")} ${next.name}` : "演出结束"}</b><small>{next ? formatNextProgramDuration(next) : "没有后续节目"}</small></div><button className="button runtime-secondary" disabled={!next} onClick={() => void command({ type: "PREPARE_NEXT" })}><SkipForward size={16} />准备下一节目</button></div>
      </main>
      <aside className="output-monitor">
        <div className="runtime-panel-heading"><span>输出监看</span><b>实时</b></div>
        <div className={`main-output ${isBlack ? "black" : ""}`}><span>{isBlack ? "MAIN OUTPUT" : snapshot.showName}</span><b>{isBlack ? "黑场" : current.name}</b></div>
        <small className="output-status">主屏 · {status === "READY" ? "媒体已预载 · 等待手动开始" : status === "PAUSED" ? "画面已暂停" : status === "ENDED" ? "节目已结束 · 黑场" : "正在输出"}</small>
        <div className="secondary-output"><span>舞台副屏 · {current.secondaryStageKind === "HTML_WIDGET" ? "HTML 小组件" : current.secondaryStageKind}</span><b>{current.name}</b><small>{current.secondaryStageLabel || "未配置资源"} · 观众可见</small></div>
        <section className="runtime-instruction-monitor"><div><span>当前岗位指令</span><b>{applicableInstructions.length}</b></div>{configurationPending ? <p>工程配置尚未同步，本区保持当前 Runtime 边界。</p> : applicableInstructions.length === 0 ? <p>当前阶段没有岗位指令。</p> : applicableInstructions.map(({ instruction, roleName, programNumber, programName }) => <article key={instruction.id} data-priority={instruction.priority}><b>{roleName}</b><span><strong>{String(programNumber).padStart(2, "0")}</strong> {programName}</span><p>{instruction.summary}</p></article>)}</section>
        <div className="runtime-event"><span>Runtime 修订</span><b>Rev. {snapshot.revision}</b><small>配置 Rev. {snapshot.configurationRevision} · 桌面端权威状态</small></div>
      </aside>
    </div>
  </div>;
}

function OutputApp({ target }: { target: "main" | "secondary" }): React.JSX.Element {
  const [snapshot, setSnapshot] = useState<RuntimeSnapshot | null>(null);
  const [barrage, setBarrage] = useState<BarrageSnapshot | null>(null);
  const [source, setSource] = useState<{ label: string; url: string | null } | null>(null);
  const [barrageLayerUrl, setBarrageLayerUrl] = useState<string | null>(null);
  useEffect(() => {
    void getRuntimeSnapshot().then(setSnapshot);
    return subscribeRuntime(setSnapshot);
  }, []);
  useEffect(() => {
    void getBarrageSnapshot().then(setBarrage);
    return subscribeBarrage(setBarrage);
  }, []);

  const current = snapshot ? getCurrentProgram(snapshot) : null;
  const label = current ? target === "main" ? current.mainStageLabel : current.secondaryStageLabel : "";
  useEffect(() => {
    let active = true;
    if (label) void getResourceUrl(label).then((url) => {
      if (active) setSource({ label, url });
    }).catch(() => { if (active) setSource({ label, url: null }); });
    return () => { active = false; };
  }, [label]);
  useEffect(() => {
    const path = barrage?.config.layerMode === "HTML" ? barrage.config.htmlLayerPath : "";
    setBarrageLayerUrl(null);
    if (path) void getResourceUrl(path).then(setBarrageLayerUrl);
  }, [barrage?.config.htmlLayerPath, barrage?.config.layerMode]);
  if (!snapshot || !current) return <div className="output-surface output-loading">正在准备输出…</div>;

  const status = snapshot.state.programStatus;
  const isBlack = target === "main" && (
    (status === "READY" && current.preStartBehavior === "BLACK") ||
    (status === "PAUSED" && snapshot.state.pauseScreen === "BLACK") ||
    (status === "ENDED" && current.postEndBehavior === "BLACK")
  );
  const resourceUrl = source?.label === label ? source.url : null;
  const isHtml = /\.html?$/i.test(label) || (target === "secondary" && current.secondaryStageKind === "HTML_WIDGET");
  const isVideo = isProgramVideo(label);
  const isImage = /\.(png|jpe?g|webp|gif)$/i.test(label);
  const isAudio = /\.(mp3|wav|m4a|aac|ogg)$/i.test(label);
  const playbackKey = `${snapshot.runtimeId}:${current.id}:${snapshot.state.playbackEpoch ?? 0}`;
  return <main className={`output-surface ${isBlack ? "output-black" : ""}`} aria-label={target === "main" ? "主屏输出" : "舞台副屏输出"}>
    {resourceUrl && isHtml && <iframe key={playbackKey} title={`${target === "main" ? "主屏" : "舞台副屏"} HTML 小组件`} sandbox="allow-scripts" src={resourceUrl} />}
    {resourceUrl && isVideo && <StageMedia key={playbackKey} src={resourceUrl} kind="VIDEO" snapshot={snapshot} useVideoPosition={target === "main"} />}
    {resourceUrl && isImage && <img src={resourceUrl} alt="" />}
    {resourceUrl && isAudio && <div className="output-fallback"><small>{target === "main" ? "MAIN STAGE" : "SECONDARY STAGE"}</small><h1>{current.name}</h1><StageMedia key={playbackKey} src={resourceUrl} kind="AUDIO" snapshot={snapshot} useVideoPosition={false} /></div>}
    {!(resourceUrl && (isHtml || isVideo || isImage || isAudio)) && <div className="output-fallback"><small>{target === "main" ? "MAIN STAGE" : "SECONDARY STAGE"}</small><h1>{current.name}</h1><p>{label ? "资源不可用或格式尚未支持" : "未配置输出资源"}</p></div>}
    {barrage && <BarrageOverlay snapshot={barrage} target={target} htmlLayerUrl={barrageLayerUrl} />}
    {isBlack && <div className="output-black-cover" aria-hidden="true" />}
  </main>;
}

function BarrageOverlay({ snapshot, target, htmlLayerUrl }: { snapshot: BarrageSnapshot; target: "main" | "secondary"; htmlLayerUrl: string | null }): React.JSX.Element | null {
  const targetMatches = snapshot.config.outputTarget === "BOTH" || (target === "main" && snapshot.config.outputTarget === "MAIN") || (target === "secondary" && snapshot.config.outputTarget === "SECONDARY");
  if (!snapshot.displayEnabled || !targetMatches) return null;
  if (snapshot.config.layerMode === "HTML") return htmlLayerUrl ? <iframe className="barrage-html-layer" title="HTML 弹幕图层" sandbox="allow-scripts" src={htmlLayerUrl} /> : null;
  return <div className="barrage-overlay" aria-label="弹幕"><div key={snapshot.generation} className="barrage-track">{snapshot.messages.map((message, index) => <span key={message.id} className="barrage-message" style={{ top: `${12 + (index % 7) * 12}%`, fontSize: `${snapshot.config.fontSizePx}px`, opacity: snapshot.config.opacity, animationDuration: `${snapshot.config.speedSeconds}s` }}>{message.displayName ? `${message.displayName}：${message.text}` : message.text}</span>)}</div></div>;
}
