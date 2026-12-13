import { useEffect, useId, useRef, useState } from "react";
import { Ellipsis, SkipForward } from "lucide-react";
import type { RuntimeProgram, RuntimeSnapshot } from "@showos/domain";

export function RuntimeQueue({ snapshot, currentLabel, formatDuration, onForceJump }: {
  snapshot: RuntimeSnapshot;
  currentLabel: string;
  formatDuration(program: RuntimeProgram): string;
  onForceJump(programId: string): void;
}): React.JSX.Element {
  const [menu, setMenu] = useState<{ programId: string; x: number; y: number } | null>(null);
  const menuId = useId();
  const menuItem = useRef<HTMLButtonElement | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const current = snapshot.state.currentProgramIndex;

  useEffect(() => {
    if (!menu) return;
    menuItem.current?.focus();
    function outside(event: PointerEvent): void {
      if (event.target instanceof Node && !menuItem.current?.contains(event.target) && !trigger.current?.contains(event.target)) setMenu(null);
    }
    function escape(event: KeyboardEvent): void {
      if (event.key !== "Escape") return;
      setMenu(null);
      trigger.current?.focus();
    }
    window.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", escape);
    };
  }, [menu]);

  function showMenu(programId: string, anchor: HTMLButtonElement, x: number, y: number): void {
    trigger.current = anchor;
    setMenu({ programId, x: Math.max(8, Math.min(window.innerWidth - 160, x)), y: Math.max(8, Math.min(window.innerHeight - 58, y)) });
  }

  return <aside className="runtime-queue" aria-label="节目队列">
    <div className="runtime-panel-heading"><h2>节目队列</h2><span>{current + 1} / {snapshot.programs.length}</span></div>
    <ol onScroll={() => { if (menu) setMenu(null); }}>
      {snapshot.programs.map((program, index) => <li key={program.id} aria-current={index === current ? "step" : undefined}
        className={`runtime-queue-row ${index === current ? "current" : ""}`}
        onContextMenu={(event) => {
          const anchor = event.currentTarget.querySelector("button");
          if (!anchor) return;
          event.preventDefault();
          showMenu(program.id, anchor, event.clientX, event.clientY);
        }}>
        <span className="runtime-queue-number">{String(index + 1).padStart(2, "0")}</span>
        <div>
          <b title={program.name}>{program.name}</b>
          <small>{index === current ? currentLabel : index === current + 1 ? "下一节目" : index < current ? "前序" : "后续"}<span> · </span>{formatDuration(program)}</small>
        </div>
        <button className="runtime-queue-trigger" type="button" aria-label={`${program.name}的节目操作`} aria-haspopup="menu"
          aria-controls={menu?.programId === program.id ? menuId : undefined} aria-expanded={menu?.programId === program.id}
          onClick={(event) => {
            const anchor = event.currentTarget;
            const rect = anchor.getBoundingClientRect();
            if (menu?.programId === program.id) setMenu(null);
            else showMenu(program.id, anchor, rect.right - 150, rect.bottom + 4);
          }}
          onKeyDown={(event) => {
            if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
            event.preventDefault();
            const anchor = event.currentTarget;
            const rect = anchor.getBoundingClientRect();
            showMenu(program.id, anchor, rect.right - 150, rect.bottom + 4);
          }}>
          <Ellipsis size={18} />
        </button>
      </li>)}
    </ol>
    {menu && <div id={menuId} className="runtime-queue-menu" role="menu" style={{ left: menu.x, top: menu.y }}>
      <button ref={menuItem} type="button" role="menuitem" onClick={() => {
        onForceJump(menu.programId);
        setMenu(null);
        trigger.current?.focus();
      }}><SkipForward size={16} />强制跳入</button>
    </div>}
  </aside>;
}
