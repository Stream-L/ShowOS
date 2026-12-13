import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { Clock3, Film, Image, Minus, Music2, Plus, SkipForward, Trash2 } from "lucide-react";
import {
  clipAt, clipEnd, EMPTY_TIMELINE, MAX_TIMELINE_MS, normalizeTimeline, resizeTimelineClip, timelineEnd, timelineMediaKind,
  trackForClip, visualAt, type ProgramTimeline, type RuntimeCommand, type RuntimeProgram, type RuntimeSnapshot, type TimelineClip, type TimelineTrack
} from "@showos/domain";
import type { ResourceRecord } from "@showos/project-store";
import { matchesTimelineProgress, type StageTarget, type TimelineProgressReport } from "../../shared/desktop-api";
import { readMediaDurationMs } from "./runtime-client";
import { TimelineResourcePicker } from "./TimelineResourcePicker";

const tracks = ["visual", "audio"] as const;
const labels = { visual: "画面轨", audio: "音频轨" };
const icons = { VIDEO: Film, IMAGE: Image, AUDIO: Music2 };
const clipName = (clip: TimelineClip): string => clip.path.split("/").at(-1) ?? clip.path;

function formatTime(ms: number): string {
  const seconds = Math.floor(ms / 1_000);
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}.${Math.floor((ms % 1_000) / 100)}`;
}

interface TimelineGridProps {
  timeline: ProgramTimeline;
  span: number;
  zoom: number;
  position?: number;
  selected?: string | undefined;
  pending?: number | null;
  invalid?: boolean | undefined;
  onSelect?(clip: TimelineClip): void;
  onPick?(position: number): void;
  onContext?(clip: TimelineClip, anchor: HTMLElement, x: number, y: number): void;
  onDrag?(clip: TimelineClip, edge: "move" | "end" | "start", event: ReactPointerEvent<HTMLElement>): void;
}

function TimelineGrid({ timeline, span, zoom, position, selected, pending, invalid, onSelect, onPick, onContext, onDrag }: TimelineGridProps): React.JSX.Element {
  const ticks = Array.from({ length: 5 }, (_, index) => span * index / 4);
  const percent = (ms: number): string => `${ms / span * 100}%`;
  return <div className="show-timeline-grid">
    <div className="show-timeline-headers"><span>时间</span>{tracks.map((track) => <span key={track}>{labels[track]}</span>)}</div>
    <div className="show-timeline-scroll">
      <div className="show-timeline-viewport" style={{ width: `${zoom * 100}%` }}>
        <div className="show-timeline-ruler" onClick={onPick ? (event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          onPick(Math.round(span * (event.clientX - rect.left) / rect.width));
        } : undefined}>
          {ticks.map((tick) => <time key={tick}>{formatTime(tick)}</time>)}
        </div>
        {tracks.map((track) => <div key={track} className="show-timeline-track" aria-label={labels[track]}>
          {timeline[track].map((clip) => {
            const Icon = icons[clip.kind];
            const end = clip.durationMs === null ? span : clipEnd(clip);
            const selectedClip = selected === clip.id;
            const muted = clip.kind === "VIDEO" ? timeline.audio.flatMap((audio) => {
              const left = Math.max(clip.startMs, audio.startMs);
              const right = Math.min(end, clipEnd(audio));
              return left < right ? [{ start: left, end: right }] : [];
            }) : [];
            return <div key={clip.id} className="show-timeline-clip" data-kind={clip.kind} data-selected={selectedClip}
              data-open={clip.durationMs === null} data-invalid={selectedClip && invalid}
              style={{ left: percent(clip.startMs), width: percent(Math.max(.1, end - clip.startMs)) }}>
              <button type="button" title={`${clipName(clip)} · ${formatTime(clip.startMs)} – ${clip.durationMs === null ? "节目结束" : formatTime(end)}`}
                aria-label={clipName(clip)} onClick={onSelect ? () => onSelect(clip) : undefined}
                onPointerDown={onDrag ? (event) => onDrag(clip, "move", event) : undefined}
                onContextMenu={onContext ? (event) => { event.preventDefault(); onContext(clip, event.currentTarget, event.clientX, event.clientY); } : undefined}
                onKeyDown={onContext ? (event) => {
                  if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
                  event.preventDefault();
                  const rect = event.currentTarget.getBoundingClientRect();
                  onContext(clip, event.currentTarget, rect.left, rect.bottom);
                } : undefined}>
                <Icon size={14} /><strong>{clipName(clip)}</strong>
                <small>{clip.durationMs === null ? "保持到节目结束" : formatTime(clip.durationMs)}</small>
              </button>
              {muted.map(({ start, end: mutedEnd }) => <span className="show-timeline-muted" key={start} title="视频原声静音"
                style={{ left: `${(start - clip.startMs) / (end - clip.startMs) * 100}%`, width: `${(mutedEnd - start) / (end - clip.startMs) * 100}%` }} />)}
              {onDrag && selectedClip && clip.durationMs !== null && <>
                <span className="show-timeline-edge start" title="调整片段左边缘" onPointerDown={(event) => onDrag(clip, "start", event)} />
                <span className="show-timeline-edge end" title="调整片段右边缘" onPointerDown={(event) => onDrag(clip, "end", event)} />
              </>}
            </div>;
          })}
        </div>)}
        {position !== undefined && <i className="show-timeline-playhead" style={{ left: percent(position) }} />}
        {pending !== null && pending !== undefined && <i className="show-timeline-playhead pending" style={{ left: percent(pending) }} />}
      </div>
    </div>
  </div>;
}

function visibleSpan(timeline: ProgramTimeline): number {
  const end = timelineEnd(timeline);
  const open = timeline.visual.some((clip) => clip.durationMs === null);
  return Math.max(5_000, Math.ceil((end + (open ? 5_000 : 0)) / 5_000) * 5_000);
}

function replaceClip(timeline: ProgramTimeline, clip: TimelineClip): ProgramTimeline {
  const track = trackForClip(clip);
  return { ...timeline, [track]: timeline[track].map((item) => item.id === clip.id ? clip : item) };
}

function sameTrackEnd(timeline: ProgramTimeline, track: TimelineTrack): number {
  return timeline[track].reduce((end, clip) => Math.max(end, clipEnd(clip)), 0);
}

async function createClip(path: string, startMs: number, hold: boolean): Promise<TimelineClip> {
  const kind = timelineMediaKind(path);
  if (!kind) throw new Error("请选择视频、图片或音频。");
  const source = kind === "IMAGE" ? undefined : Math.floor(await readMediaDurationMs(path, kind));
  return {
    id: crypto.randomUUID(), path, kind, startMs, inMs: 0,
    durationMs: source === undefined ? hold ? null : 5_000 : Math.min(MAX_TIMELINE_MS - startMs, source),
    ...(source !== undefined ? { sourceDurationMs: source } : {})
  };
}

function SecondsField({ label, value, onChange }: { label: string; value: number; onChange(value: number): void }): React.JSX.Element {
  const [draft, setDraft] = useState(String(value / 1000));
  useEffect(() => setDraft(String(value / 1000)), [value]);
  return <label>{label}<input type="number" min="0" step=".1" value={draft}
    onChange={(event) => setDraft(event.target.value)}
    onBlur={() => {
      if (draft !== "" && Number.isFinite(Number(draft))) onChange(Math.round(Number(draft) * 1000));
      setDraft(String(value / 1000));
    }}
    onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} /></label>;
}

export function TimelineEditor({ program, resources, onChange }: {
  program: RuntimeProgram;
  resources: readonly ResourceRecord[];
  onChange(timeline: ProgramTimeline): void;
}): React.JSX.Element {
  const [editingTimeline, setEditingTimeline] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [error, setError] = useState("");
  const [dragged, setDragged] = useState<TimelineClip | null>(null);
  const [conflict, setConflict] = useState(false);
  const dragCleanup = useRef<(() => void) | null>(null);
  const activeEditor = useRef(true);
  const timeline = program.timeline ?? EMPTY_TIMELINE;
  const span = visibleSpan(timeline);
  const clips = [...timeline.visual, ...timeline.audio];
  const current = clips.find((clip) => clip.id === selected);
  const currentTrack = current ? timeline[trackForClip(current)] : [];
  const currentIndex = currentTrack.findIndex((clip) => clip.id === selected);
  useEffect(() => {
    activeEditor.current = true;
    return () => { activeEditor.current = false; dragCleanup.current?.(); };
  }, []);

  function commit(next: ProgramTimeline): void {
    try {
      onChange(normalizeTimeline(next));
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "无法更新片段。");
    }
  }

  async function openTimeline(): Promise<void> {
    if (program.timeline) {
      setEditingTimeline(true);
      setSelected((previous) => previous ?? clips[0]?.id);
      return;
    }
    setBusy(true);
    try {
      const kind = timelineMediaKind(program.mainStageLabel);
      if (program.mainStageLabel && !kind) throw new Error("启用前请将当前输出改为视频、图片或音频。");
      const initial = kind ? await createClip(program.mainStageLabel, 0, true) : null;
      if (!activeEditor.current) return;
      if (initial) {
        const track = trackForClip(initial);
        commit({ ...EMPTY_TIMELINE, [track]: [initial] });
        setSelected(initial.id);
      } else commit(EMPTY_TIMELINE);
      setEditingTimeline(true);
    } catch (caught) {
      if (activeEditor.current) setError(caught instanceof Error ? caught.message : "无法启用时间轴。");
    } finally {
      if (activeEditor.current) setBusy(false);
    }
  }

  async function append(paths: string[]): Promise<void> {
    if (!paths.length) return;
    setError("");
    setBusy(true);
    try {
      let next = timeline;
      let last: TimelineClip | undefined;
      for (const path of paths) {
        const track = timelineMediaKind(path) === "AUDIO" ? "audio" : "visual";
        const start = sameTrackEnd(next, track);
        if (!Number.isFinite(start)) throw new Error("请先给末尾的图片设置停留时间，再添加后续画面。");
        const hold = paths.length === 1 && next.visual.length === 0;
        last = await createClip(path, start, hold);
        next = { ...next, [track]: [...next[track], last] };
      }
      if (!activeEditor.current || !last) return;
      onChange(normalizeTimeline(next));
      setError("");
      setSelected(last.id);
      setAdding(false);
    } catch (caught) {
      if (activeEditor.current) setError(caught instanceof Error ? caught.message : "无法添加素材。");
    } finally {
      if (activeEditor.current) setBusy(false);
    }
  }

  function reorder(direction: -1 | 1): void {
    if (!current) return;
    const other = currentTrack[currentIndex + direction];
    if (!other) return;
    const [left, right] = direction < 0 ? [other, current] : [current, other];
    if (left.durationMs === null || right.durationMs === null) {
      setError("调整顺序前，请先给末尾图片设置停留时间。");
      return;
    }
    const track = trackForClip(current);
    const gap = right.startMs - clipEnd(left);
    commit({ ...timeline, [track]: currentTrack.map((clip) => {
      if (clip.id === right.id) return { ...right, startMs: left.startMs };
      if (clip.id === left.id) return { ...left, startMs: left.startMs + right.durationMs! + gap };
      return clip;
    }) });
  }

  function drag(clip: TimelineClip, edge: "move" | "start" | "end", event: ReactPointerEvent<HTMLElement>): void {
    if (event.button !== 0 || busy) return;
    event.preventDefault();
    setSelected(clip.id);
    setError("");
    const trackElement = event.currentTarget.closest(".show-timeline-track");
    const width = trackElement?.getBoundingClientRect().width ?? 0;
    if (width < 1) return;
    const initialX = event.clientX;
    let candidate = clip;
    let moved = false;
    let dragError = "";
    const boundaries = [0, ...clips.filter((item) => item.id !== clip.id)
      .flatMap((item) => [item.startMs, clipEnd(item)]).filter(Number.isFinite)];
    function snap(value: number): number {
      const nearest = boundaries.reduce((best, point) => Math.abs(point - value) < Math.abs(best - value) ? point : best, Infinity);
      return Math.abs(nearest - value) * width / span < 8 ? nearest : Math.round(value / 100) * 100;
    }
    function move(pointer: PointerEvent): void {
      if (Math.abs(pointer.clientX - initialX) < 3 && !moved) return;
      moved = true;
      const delta = (pointer.clientX - initialX) / width * span;
      candidate = edge === "move"
        ? { ...clip, startMs: Math.max(0, snap(clip.startMs + delta)) }
        : resizeTimelineClip(clip, edge, snap((edge === "start" ? clip.startMs : clipEnd(clip)) + delta));

      try {
        normalizeTimeline(replaceClip(timeline, candidate));
        dragError = "";
      } catch (caught) {
        dragError = caught instanceof Error ? caught.message : "无法移动或调整片段。";
      }
      setDragged(candidate);
      setConflict(!!dragError);
    }
    function finish(): void {
      cancel();
      if (moved) {
        if (dragError) setError(dragError);
        else commit(replaceClip(timeline, candidate));
      }
    }
    function cancel(): void {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", cancel);
      dragCleanup.current = null;
      setDragged(null);
      setConflict(false);
    }
    dragCleanup.current?.();
    dragCleanup.current = cancel;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", cancel);
  }

  return <div className="show-timeline-editor">
    <div className="show-timeline-toolbar">
      {editingTimeline
        ? <button type="button" className="button secondary" disabled={busy} onClick={() => setEditingTimeline(false)}>返回普通模式</button>
        : <button type="button" className="button secondary" disabled={busy} onClick={() => void openTimeline()}>时间轴编辑</button>}
      {program.timeline && <button type="button" className="button secondary" disabled={busy} onClick={() => {
        setError("");
        setAdding(true);
      }}><Plus size={15} />添加素材</button>}
      {editingTimeline && <div className="show-timeline-zoom">
        <button className="icon-button" title="缩小时间轴" disabled={zoom <= 1} onClick={() => setZoom((value) => Math.max(1, value / 2))}><Minus size={16} /></button>
        <button className="icon-button" title="放大时间轴" disabled={zoom >= 8} onClick={() => setZoom((value) => value * 2)}><Plus size={16} /></button>
      </div>}
    </div>
    {adding && createPortal(<TimelineResourcePicker resources={resources} busy={busy} error={error}
      onAdd={(paths) => void append(paths)} onCancel={() => { setAdding(false); setError(""); }} />, document.body)}
    {!adding && error && <p className="timeline-error" role="alert">{error}</p>}
    {program.timeline && (editingTimeline
      ? <TimelineGrid timeline={dragged ? replaceClip(timeline, dragged) : timeline} span={span} zoom={zoom}
        selected={selected} invalid={conflict} onSelect={(clip) => setSelected(clip.id)} onDrag={drag} />
      : <div className="show-timeline-list">{tracks.map((track) => <div key={track}>
        <strong>{labels[track]}</strong>
        {timeline[track].map((clip) => <button key={clip.id} className="button ghost" aria-pressed={clip.id === selected}
          onClick={() => setSelected(clip.id)}>{formatTime(clip.startMs)} · {clipName(clip)}</button>)}
      </div>)}</div>)}
    {current && <div className="show-timeline-inspector" key={current.id}>
      <strong title={current.path}>{clipName(current)}</strong>
      {editingTimeline && <>
        <SecondsField label="起点（秒）" value={current.startMs} onChange={(startMs) => commit(replaceClip(timeline, { ...current, startMs }))} />
        {current.kind !== "IMAGE" && <SecondsField label="裁入（秒）" value={current.inMs} onChange={(inMs) => commit(replaceClip(timeline, { ...current, inMs }))} />}
        {current.durationMs !== null && <SecondsField label={current.kind === "IMAGE" ? "停留（秒）" : "时长（秒）"} value={current.durationMs}
          onChange={(durationMs) => commit(replaceClip(timeline, resizeTimelineClip(current, "end", current.startMs + durationMs)))} />}
        {current.kind === "IMAGE" && <label className="show-timeline-hold"><input type="checkbox" checked={current.durationMs === null}
          onChange={(event) => commit(replaceClip(timeline, { ...current, durationMs: event.target.checked ? null : 5_000 }))} />保持到节目结束</label>}
        {current.kind === "IMAGE" && timeline.audio.length > 0 && <button className="button secondary"
          onClick={() => commit(replaceClip(timeline, { ...current, durationMs: sameTrackEnd(timeline, "audio") - current.startMs }))}>对齐音频尾端</button>}
      </>}
      <button className="button ghost" disabled={currentIndex <= 0} onClick={() => reorder(-1)}>前移片段</button>
      <button className="button ghost" disabled={currentIndex >= currentTrack.length - 1} onClick={() => reorder(1)}>后移片段</button>
      <button className="icon-button" title="移除片段" aria-label="移除片段" onClick={() => {
        const track = trackForClip(current);
        commit({ ...timeline, [track]: timeline[track].filter((clip) => clip.id !== current.id) });
        setSelected(undefined);
      }}><Trash2 size={16} /></button>
    </div>}
  </div>;
}

export function LiveTimeline({ snapshot, program, target, onCommand }: {
  snapshot: RuntimeSnapshot;
  program: RuntimeProgram & { timeline: ProgramTimeline };
  target: StageTarget;
  onCommand(command: RuntimeCommand): void;
}): React.JSX.Element {
  const [report, setReport] = useState<TimelineProgressReport | null>(null);
  const [pending, setPending] = useState<number | null>(null);
  const [menu, setMenu] = useState<{ clip: TimelineClip; anchor: HTMLElement; x: number; y: number } | null>(null);
  const menuItem = useRef<HTMLButtonElement>(null);
  const status = snapshot.state.programStatus;
  const canSeek = status === "PLAYING" || status === "PAUSED";
  const canJump = canSeek || status === "READY";
  const validReport = status === "PLAYING" && report && matchesTimelineProgress(report, snapshot) ? report : null;
  const position = validReport?.positionMs ?? snapshot.state.timelinePositionMs ?? 0;
  const end = timelineEnd(program.timeline);
  const visual = visualAt(program.timeline, position);
  const audio = clipAt(program.timeline.audio, position);
  useEffect(() => {
    let current = true;
    setReport(null);
    const unsubscribe = window.showOS?.onTimelineProgressChanged((stage, progress) => {
      if (stage !== target) return;
      current = false;
      setReport(progress);
    });
    void window.showOS?.getTimelineProgress(target).then((progress) => { if (current) setReport(progress); }).catch(() => undefined);
    return () => { current = false; unsubscribe?.(); };
  }, [target]);
  useEffect(() => {
    if (!menu) return;
    menuItem.current?.focus();
    const close = (event: PointerEvent): void => { if (event.target !== menuItem.current && event.target instanceof Node && !menuItem.current?.contains(event.target)) setMenu(null); };
    const escape = (event: KeyboardEvent): void => {
      if (event.key === "Escape") { setMenu(null); menu.anchor.focus(); }
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", escape);
    return () => { window.removeEventListener("pointerdown", close); window.removeEventListener("keydown", escape); };
  }, [menu]);
  useEffect(() => setPending(null), [snapshot.state.mediaSeekRevision]);

  const indicator = status === "READY" ? "开播起点" : validReport?.status === "MISSING" ? "素材不可用"
    : validReport?.status === "WAITING" ? "正在缓冲" : status === "PLAYING" && !validReport ? "等待舞台输出"
      : validReport?.status === "FINISHED" ? "素材已播完 · 等待结束节目" : status === "PAUSED" ? "已暂停" : "";
  return <section className="show-live-timeline" aria-label="节目时间轴">
    <header><h2><Clock3 size={17} />素材进度</h2><output aria-label="素材播放位置">{formatTime(position)} / {formatTime(end)}</output></header>
    <p>{visual ? clipName(visual) : "无画面"} · {audio ? `伴奏 ${clipName(audio)}` : visual?.kind === "VIDEO" ? "视频原声" : "静音"}{indicator ? ` · ${indicator}` : ""}</p>
    <TimelineGrid timeline={program.timeline} span={visibleSpan(program.timeline)} zoom={1} position={position} pending={pending}
      {...(canSeek ? { onPick: (ms: number) => setPending(Math.min(end, Math.max(0, ms))) } : {})}
      {...(canJump ? { onContext: (clip: TimelineClip, anchor: HTMLElement, x: number, y: number) => setMenu({
        clip, anchor, x: Math.max(8, Math.min(innerWidth - 198, x)), y: Math.max(8, Math.min(innerHeight - 56, y))
      }) } : {})} />
    <div className="show-timeline-seek">
      <input type="range" min="0" max={Math.max(1, end)} step="1" aria-label="节目素材进度" disabled={!canSeek || end === 0}
        value={pending ?? position} onChange={(event) => setPending(event.currentTarget.valueAsNumber)} />
      {pending !== null && <time>{formatTime(pending)}</time>}
      <button className="button runtime-secondary" disabled={!canSeek || pending === null} onClick={() => {
        if (pending !== null) onCommand({ type: "SEEK_PROGRAM_TIMELINE", programId: program.id, positionMs: pending });
      }}>跳转到此处</button>
    </div>
    {menu && canJump && createPortal(<div className="runtime-queue-menu timeline-context-menu" role="menu" style={{ left: menu.x, top: menu.y }}>
      <button type="button" role="menuitem" ref={menuItem} onClick={() => {
        onCommand({ type: "FORCE_JUMP_TIMELINE", programId: program.id, clipId: menu.clip.id });
        setMenu(null);
        menu.anchor.focus();
      }}><SkipForward size={15} />强制跳入此片段</button>
    </div>, document.body)}
  </section>;
}
