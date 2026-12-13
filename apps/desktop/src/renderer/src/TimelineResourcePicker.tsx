import { useEffect, useId, useRef, useState } from "react";
import { Film, Image, Music2, Plus, X } from "lucide-react";
import { timelineMediaKind } from "@showos/domain";
import type { ResourceRecord } from "@showos/project-store";
import { getResourceUrl } from "./runtime-client";

const types = {
  VIDEO: { label: "视频", Icon: Film },
  IMAGE: { label: "图片", Icon: Image },
  AUDIO: { label: "音频", Icon: Music2 }
} as const;

function ImageThumbnail({ path }: { path: string }): React.JSX.Element {
  const thumbnail = useRef<HTMLSpanElement>(null);
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    const element = thumbnail.current;
    if (!element) return;
    let active = true;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      observer.disconnect();
      void getResourceUrl(path).catch(() => null).then((resolved) => {
        if (active) setUrl(resolved);
      });
    });
    observer.observe(element);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [path]);

  return <span ref={thumbnail} className="timeline-picker-type timeline-picker-thumbnail">
    <Image size={15} />图片
    {url && <img src={url} alt="" decoding="async" onError={() => setUrl(null)} />}
  </span>;
}

export function TimelineResourcePicker({ resources, busy, error, onAdd, onCancel }: {
  resources: readonly ResourceRecord[];
  busy: boolean;
  error: string;
  onAdd(paths: string[]): void;
  onCancel(): void;
}): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(() => new Set<string>());
  const term = query.trim().toLowerCase();
  const media = resources.flatMap((resource) => {
    const kind = timelineMediaKind(resource.relativePath);
    return kind ? [{ resource, kind }] : [];
  });
  const visible = media.filter(({ resource }) => resource.displayName.toLowerCase().includes(term) || resource.relativePath.toLowerCase().includes(term));

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    search.current?.focus();
    return () => element.close();
  }, []);

  function toggle(path: string, checked: boolean): void {
    setSelected((previous) => {
      const next = new Set(previous);
      if (checked) next.add(path);
      else next.delete(path);
      return next;
    });
  }

  return <dialog ref={dialog} className="modal timeline-resource-picker" aria-labelledby={titleId}
    onKeyDown={(event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if (!busy) onCancel();
    }}
    onCancel={(event) => {
      event.preventDefault();
      if (!busy) onCancel();
    }}>
    <header>
      <h2 id={titleId}>从项目资源选择</h2>
      <button type="button" className="icon-button" aria-label="关闭素材选择" disabled={busy} onClick={onCancel}><X size={20} /></button>
    </header>
    <div className="timeline-picker-search">
      <input ref={search} type="search" aria-label="搜索素材" placeholder="按文件名或路径搜索" disabled={busy}
        value={query} onChange={(event) => setQuery(event.currentTarget.value)} />
      <small>{visible.length} / {media.length} 项素材</small>
    </div>
    <div className="timeline-picker-list" aria-label="项目素材列表">
      {visible.length === 0 ? <p className="empty-state">{term ? "没有匹配的素材。" : "资源池里还没有视频、图片或音频。"}</p>
        : visible.map(({ resource, kind }) => {
          const { label, Icon } = types[kind];
          return <label className="timeline-picker-row" key={resource.id}>
            <input type="checkbox" checked={selected.has(resource.relativePath)} disabled={busy}
              onChange={(event) => toggle(resource.relativePath, event.currentTarget.checked)} />
            {kind === "IMAGE"
              ? <ImageThumbnail key={resource.relativePath} path={resource.relativePath} />
              : <span className="timeline-picker-type"><Icon size={15} />{label}</span>}
            <span className="timeline-picker-file"><strong>{resource.displayName}</strong><small>{resource.relativePath}</small></span>
          </label>;
        })}
    </div>
    {error && <p className="timeline-error timeline-picker-error" role="alert">{error}</p>}
    <footer>
      <span role="status">已选 {selected.size} 项</span>
      <button type="button" className="button secondary" disabled={busy} onClick={onCancel}>取消</button>
      <button type="button" className="button primary" disabled={busy || !selected.size} onClick={() => onAdd([...selected])}>
        <Plus size={15} />{busy ? "正在读取素材…" : "添加所选素材"}
      </button>
    </footer>
  </dialog>;
}
