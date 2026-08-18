import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server, type ServerResponse } from "node:http";
import { networkInterfaces } from "node:os";
import type { Duplex } from "node:stream";
import { getProgramEstimatedDurationMs, type RuntimeSnapshot } from "@showos/domain";
import type { InstructionRecord, ProjectConfig, RoleRecord } from "@showos/project-store";

export interface TerminalServerInfo {
  readonly url: string;
  readonly joinCode: string;
}

export interface TerminalRoleSummary {
  readonly id: string;
  readonly name: string;
  readonly description: string;
}

export interface TerminalRolesResponse {
  readonly protocolVersion: 1;
  readonly serverTime: number;
  readonly roles: readonly TerminalRoleSummary[];
}

export interface TerminalViewSnapshot {
  readonly protocolVersion: 1;
  readonly serverTime: number;
  readonly role: RoleRecord;
  readonly show: {
    readonly projectId: string;
    readonly name: string;
    readonly configurationRevision: number;
  };
  readonly runtime: {
    readonly runtimeId: string;
    readonly revision: number;
    readonly currentProgramNumber: number;
    readonly totalPrograms: number;
    readonly programStatus: RuntimeSnapshot["state"]["programStatus"];
    readonly elapsedMs: number;
    readonly activeSince: string | null;
    readonly currentProgram: TerminalProgramSummary;
    readonly nextProgram: TerminalProgramSummary | null;
    readonly programs: readonly TerminalProgramSummary[];
  };
  readonly instructions: readonly TerminalInstruction[];
}

export interface TerminalProgramSummary {
  readonly id: string;
  readonly number: number;
  readonly name: string;
  readonly expectedDurationMs: number | null;
  readonly estimatedDurationMs: number;
  readonly isEstimated: boolean;
}

export interface TerminalInstruction extends InstructionRecord {
  readonly sourceProgramNumber: number;
  readonly sourceProgramName: string;
  readonly sourceLabel: string;
  readonly phaseLabel: string;
}

const TERMINAL_HTML = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ShowOS 岗位终端</title><style>
*{box-sizing:border-box}body{margin:0;background:#111816;color:#eef4f1;font-family:system-ui,"Microsoft YaHei",sans-serif}main{width:min(680px,100%);min-height:100vh;margin:auto;padding:24px}header{display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #2b3834;padding-bottom:18px}h1{font-size:clamp(30px,9vw,58px);margin:34px 0 8px;overflow-wrap:anywhere}.muted{color:#8fa09a}.status{color:#49caa4}.clock{font:300 clamp(48px,16vw,88px) Consolas,monospace;margin:14px 0 12px}.terminal-progress{height:7px;overflow:hidden;background:#35413e}.terminal-progress i{display:block;width:0;height:100%;background:#49caa4}.remaining{display:flex;justify-content:flex-end;margin:8px 0 22px;color:#bce8da;font-weight:700}.panel{border-left:4px solid #e6ad50;background:#1a2421;padding:18px;margin:14px 0}.panel b{display:block;font-size:20px;margin-top:8px;overflow-wrap:anywhere}label,input,select,button{font:inherit}input,select{width:100%;border:1px solid #52615c;background:#0b100f;color:#fff;padding:11px}button{border:0;background:#178e70;color:#fff;padding:11px 16px;font-weight:700;cursor:pointer}button:disabled{cursor:not-allowed;opacity:.45}.form{display:grid;gap:14px;margin-top:28px}.form label{display:grid;gap:7px}.actions{display:flex;gap:10px;align-items:center}.hidden{display:none!important}.empty{background:#1a2421;border:1px solid #33423d;padding:18px;margin-top:18px}.instruction{border-left-color:#49caa4}.instruction[data-priority="URGENT"]{border-left-color:#e56a62}.instruction small{display:block;margin-top:8px;color:#aebdb8;white-space:pre-wrap}.role-badge{display:inline-flex;margin-top:18px;padding:6px 9px;background:#22312d;color:#9ddccb;font-size:13px;font-weight:700}.program-lookup{border-left-color:#49caa4}.program-lookup label,.program-lookup strong,.program-lookup small{display:block}.program-lookup select{margin-top:8px}.program-lookup strong{margin-top:11px;color:#bce8da;font-size:15px}.program-lookup small{margin-top:6px;color:#8fa09a;line-height:1.5}
</style><style>.program-heading{display:flex;align-items:baseline;gap:12px;margin-top:34px}.program-heading span{color:#73a596;font-size:clamp(26px,8vw,50px);font-weight:700}.program-heading h1{margin:0}</style></head><body><main><header><b>ShowOS 岗位终端</b><span id="connection" class="muted">未连接</span></header>
<section id="join" class="form"><label>加入码<input id="code" maxlength="6" autocomplete="off" inputmode="text"></label><div class="actions"><button id="verify">验证加入码</button></div></section>
<section id="role-step" class="form hidden"><label>选择岗位<select id="role"></select></label><div id="no-roles" class="empty hidden">尚未配置岗位，暂时不能进入岗位终端。请先在 ShowOS 配置页面创建岗位。</div><div class="actions"><button id="enter">进入岗位终端</button><button id="change-code" type="button">更换加入码</button></div></section>
<section id="runtime" class="hidden"><span id="role-badge" class="role-badge"></span><span id="kicker" class="status"></span><div class="program-heading"><span id="program-number"></span><h1 id="program"></h1></div><div id="timing"><div id="clock" class="clock">00:00.0</div><div class="terminal-progress"><i id="progress-bar"></i></div><div id="remaining" class="remaining"></div><div class="panel"><span class="muted">当前状态</span><b id="state"></b></div></div><div id="next-panel" class="panel"><span class="muted">下一节目</span><b id="next"></b></div><div class="panel program-lookup"><label>查询节目预计开始时间<select id="program-query"></select></label><strong id="program-estimate"></strong><small>根据当前进度和各节目预计时长计算，现场调整会改变结果。</small></div><div id="instructions"></div><small id="revision" class="muted"></small></section>
</main><script>
let source,currentSnapshot,retryTimer;const codeKey='showos-terminal-join-code',roleKey='showos-terminal-role-id';const stateNames={IDLE:'等待准备',READY:'已准备，等待中控开始',PLAYING:'节目进行中',PAUSED:'节目已暂停',ENDED:'节目已结束'};
const q=s=>document.querySelector(s);function show(id){q(id).classList.remove('hidden')}function hide(id){q(id).classList.add('hidden')}
function elapsed(s){const base=s.runtime.elapsedMs||0;if(s.runtime.programStatus!=='PLAYING'||!s.runtime.activeSince)return base;const started=Date.parse(s.runtime.activeSince),now=Date.now()+(window.showOSServerClockOffset||0);return Number.isFinite(started)?base+Math.max(0,now-started):base;}
function formatClock(ms){const total=Math.floor(ms/1000),tenths=Math.floor(ms%1000/100);return String(Math.floor(total/60)).padStart(2,'0')+':'+String(total%60).padStart(2,'0')+'.'+tenths;}
function formatTime(ms){return new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(ms));}
function updateProgramEstimate(){if(!currentSnapshot)return;const selected=currentSnapshot.runtime.programs.find(program=>program.id===q('#program-query').value);if(!selected)return;const currentNumber=currentSnapshot.runtime.currentProgramNumber,status=currentSnapshot.runtime.programStatus;if(selected.number<currentNumber){q('#program-estimate').textContent=String(selected.number).padStart(2,'0')+' · '+selected.name+' · 已结束';return}if(selected.number===currentNumber){q('#program-estimate').textContent=String(selected.number).padStart(2,'0')+' · '+selected.name+' · '+(stateNames[status]||status);return}let wait=Math.max(0,currentSnapshot.runtime.currentProgram.estimatedDurationMs-elapsed(currentSnapshot));for(const program of currentSnapshot.runtime.programs){if(program.number>currentNumber&&program.number<selected.number)wait+=program.estimatedDurationMs}const now=Date.now()+(window.showOSServerClockOffset||0),assumption=status==='PLAYING'?'预计 ':'若现在继续，预计 ';q('#program-estimate').textContent=String(selected.number).padStart(2,'0')+' · '+selected.name+' · '+assumption+formatTime(now+wait)+'（约 '+Math.ceil(wait/60000)+' 分钟后）';}
function updateClock(){if(!currentSnapshot)return;const elapsedMs=elapsed(currentSnapshot),estimate=currentSnapshot.runtime.currentProgram.estimatedDurationMs,remaining=Math.max(0,estimate-elapsedMs),overtime=Math.max(0,elapsedMs-estimate);q('#clock').textContent=formatClock(elapsedMs);q('#remaining').textContent=overtime>0?'已超时 '+formatClock(overtime):(currentSnapshot.runtime.currentProgram.isEstimated?'估计剩余 ':'剩余 ')+formatClock(remaining);q('#progress-bar').style.width=Math.min(100,elapsedMs/estimate*100)+'%';updateProgramEstimate();}
function syncClock(response,requestedAt){const serverNow=Number(response.headers.get('x-showos-server-time'));if(Number.isFinite(serverNow))window.showOSServerClockOffset=serverNow-(requestedAt+Date.now())/2;}
function showJoin(message){source?.close();clearTimeout(retryTimer);currentSnapshot=null;show('#join');hide('#role-step');hide('#runtime');q('#connection').textContent=message||'未连接';q('#connection').className='muted';}
function showRoles(roles,preferredRoleId){hide('#join');show('#role-step');hide('#runtime');const select=q('#role');select.replaceChildren();for(const role of roles){const option=document.createElement('option');option.value=role.id;option.textContent=role.name;select.append(option);}const empty=roles.length===0;q('#enter').disabled=empty;empty?show('#no-roles'):hide('#no-roles');if(!empty&&roles.some(role=>role.id===preferredRoleId))select.value=preferredRoleId;q('#connection').textContent=empty?'等待配置岗位':'请选择岗位';q('#connection').className='muted';if(empty)retryTimer=setTimeout(()=>loadRoles(localStorage.getItem(codeKey),true),1500);}
function render(payload){const previous=q('#program-query').value;currentSnapshot=payload;hide('#join');hide('#role-step');show('#runtime');q('#connection').textContent='已同步';q('#connection').className='status';q('#role-badge').textContent=payload.role.name;q('#kicker').textContent='当前节目 · '+String(payload.runtime.currentProgramNumber).padStart(2,'0')+' / '+String(payload.runtime.totalPrograms).padStart(2,'0');q('#program').textContent=String(payload.runtime.currentProgram.number).padStart(2,'0')+' · '+payload.runtime.currentProgram.name;q('#state').textContent=stateNames[payload.runtime.programStatus]||payload.runtime.programStatus;q('#next').textContent=payload.runtime.nextProgram?String(payload.runtime.nextProgram.number).padStart(2,'0')+' · '+payload.runtime.nextProgram.name:'演出结束';q('#revision').textContent=payload.show.name+' · Runtime Rev. '+payload.runtime.revision;const query=q('#program-query');query.replaceChildren();for(const program of payload.runtime.programs){const option=document.createElement('option');option.value=program.id;option.textContent=String(program.number).padStart(2,'0')+' · '+program.name;query.append(option)}query.value=payload.runtime.programs.some(program=>program.id===previous)?previous:(payload.runtime.nextProgram?.id||payload.runtime.currentProgram.id);payload.role.terminalVisibility.currentTiming?show('#timing'):hide('#timing');payload.role.terminalVisibility.nextProgram?show('#next-panel'):hide('#next-panel');const list=q('#instructions');list.replaceChildren();if(payload.role.terminalVisibility.instructions){for(const instruction of payload.instructions){const panel=document.createElement('div');panel.className='panel instruction';panel.dataset.priority=instruction.priority;const label=document.createElement('span');label.className='muted';label.textContent=instruction.priority==='URGENT'?'紧急指令':instruction.priority==='IMPORTANT'?'重要指令':'岗位指令';const source=document.createElement('small');source.className='muted';source.textContent=instruction.sourceLabel+' · '+instruction.phaseLabel;const summary=document.createElement('b');summary.textContent=instruction.summary;panel.append(label,source,summary);if(instruction.details){const details=document.createElement('small');details.textContent=instruction.details;panel.append(details);}list.append(panel);}}updateClock();}
async function loadRoles(savedCode,automatic=false){const code=(savedCode||q('#code').value).trim().toUpperCase();if(!code)return;const requestedAt=Date.now();try{const response=await fetch('/api/roles?code='+encodeURIComponent(code));if(response.status===401){localStorage.removeItem(codeKey);localStorage.removeItem(roleKey);showJoin('加入码无效');if(!automatic)alert('加入码无效');return;}if(!response.ok)throw new Error();syncClock(response,requestedAt);const payload=await response.json();localStorage.setItem(codeKey,code);q('#code').value=code;showRoles(payload.roles,localStorage.getItem(roleKey));const savedRole=localStorage.getItem(roleKey);if(savedRole&&payload.roles.some(role=>role.id===savedRole))await connectTerminal(code,savedRole,true);}catch{q('#connection').textContent='无法连接';q('#connection').className='muted';if(automatic)retryTimer=setTimeout(()=>loadRoles(code,true),1500);}}
async function connectTerminal(savedCode,savedRoleId,automatic=false){const code=(savedCode||localStorage.getItem(codeKey)||'').trim().toUpperCase(),roleId=savedRoleId||q('#role').value;if(!code||!roleId)return;clearTimeout(retryTimer);const requestedAt=Date.now();try{const response=await fetch('/api/terminal?code='+encodeURIComponent(code)+'&roleId='+encodeURIComponent(roleId));if(response.status===401){localStorage.removeItem(codeKey);localStorage.removeItem(roleKey);showJoin('加入码无效');return;}if(response.status===404||response.status===409){localStorage.removeItem(roleKey);await loadRoles(code,false);return;}if(!response.ok)throw new Error();syncClock(response,requestedAt);const payload=await response.json();localStorage.setItem(codeKey,code);localStorage.setItem(roleKey,roleId);render(payload);source?.close();source=new EventSource('/api/terminal/stream?code='+encodeURIComponent(code)+'&roleId='+encodeURIComponent(roleId));source.addEventListener('snapshot',event=>render(JSON.parse(event.data)));source.addEventListener('role-invalid',()=>{localStorage.removeItem(roleKey);source?.close();void loadRoles(code,false);});source.onerror=()=>{source?.close();q('#connection').textContent='正在重连';q('#connection').className='muted';retryTimer=setTimeout(()=>connectTerminal(code,roleId,true),1500);};}catch{q('#connection').textContent='正在重连';q('#connection').className='muted';if(automatic)retryTimer=setTimeout(()=>connectTerminal(code,roleId,true),1500);}}
q('#verify').onclick=()=>loadRoles();q('#enter').onclick=()=>connectTerminal();q('#change-code').onclick=()=>{localStorage.removeItem(codeKey);localStorage.removeItem(roleKey);showJoin();};q('#program-query').onchange=updateProgramEstimate;setInterval(updateClock,200);const savedCode=localStorage.getItem(codeKey);if(savedCode){q('#code').value=savedCode;void loadRoles(savedCode,true);}
const baseRender=render;render=payload=>{baseRender(payload);q('#kicker').textContent='当前节目 '+String(payload.runtime.currentProgramNumber).padStart(2,'0')+' / '+String(payload.runtime.totalPrograms).padStart(2,'0');q('#program-number').textContent=String(payload.runtime.currentProgram.number).padStart(2,'0');q('#program').textContent=payload.runtime.currentProgram.name;q('#next').textContent=payload.runtime.nextProgram?String(payload.runtime.nextProgram.number).padStart(2,'0')+' '+payload.runtime.nextProgram.name:'演出结束';for(const option of q('#program-query').options){const program=payload.runtime.programs.find(item=>item.id===option.value);if(program)option.textContent=String(program.number).padStart(2,'0')+' '+program.name;}};
</script></body></html>`;

interface TerminalClient {
  readonly response: ServerResponse;
  readonly roleId: string;
}

interface WebSocketClient {
  readonly socket: Duplex;
  readonly roleId: string;
}

export class TerminalServer {
  readonly joinCode: string;
  readonly #clients = new Set<TerminalClient>();
  readonly #webSocketClients = new Set<WebSocketClient>();
  readonly #snapshot: () => RuntimeSnapshot;
  readonly #config: () => ProjectConfig;
  #server: Server | null = null;
  #info: TerminalServerInfo | null = null;

  constructor(snapshot: () => RuntimeSnapshot, config: () => ProjectConfig, fixedJoinCode?: string | null) {
    this.#snapshot = snapshot;
    this.#config = config;
    this.joinCode = fixedJoinCode ?? randomBytes(3).toString("hex").toUpperCase();
  }

  async listen(host = "127.0.0.1", port = 17640): Promise<TerminalServerInfo> {
    if (this.#info) return this.#info;
    this.#server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
      if (url.pathname === "/") {
        response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        response.end(TERMINAL_HTML);
        return;
      }
      if (url.pathname === "/health") {
        response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        response.end(JSON.stringify({ ok: true }));
        return;
      }
      if (url.searchParams.get("code") !== this.joinCode) {
        writeJson(response, 401, { error: "invalid_join_code" });
        return;
      }
      if (url.pathname === "/api/roles") {
        const payload = this.getRoles();
        writeJson(response, 200, payload, true);
        return;
      }
      if (url.pathname === "/api/terminal") {
        const result = this.getTerminalPayload(url.searchParams.get("roleId"));
        if (result.status !== 200) {
          writeJson(response, result.status, { error: result.error });
          return;
        }
        writeJson(response, 200, result.payload, true);
        return;
      }
      if (url.pathname === "/api/terminal/stream") {
        const roleId = url.searchParams.get("roleId");
        const result = this.getTerminalPayload(roleId);
        if (result.status !== 200) {
          writeJson(response, result.status, { error: result.error });
          return;
        }
        response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
        response.write(sseEvent("snapshot", result.payload));
        const client = { response, roleId: roleId! };
        this.#clients.add(client);
        request.on("close", () => this.#clients.delete(client));
        return;
      }
      writeJson(response, 404, { error: "not_found" });
    });
    this.#server.on("upgrade", (request, socket) => {
      const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
      const key = request.headers["sec-websocket-key"];
      const roleId = url.searchParams.get("roleId");
      const result = this.getTerminalPayload(roleId);
      if (url.pathname !== "/ws/terminal" || url.searchParams.get("code") !== this.joinCode || typeof key !== "string" || result.status !== 200) {
        socket.destroy();
        return;
      }
      const accept = createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
      socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
      const client = { socket, roleId: roleId! };
      this.#webSocketClients.add(client);
      socket.on("close", () => this.#webSocketClients.delete(client));
      socket.on("error", () => this.#webSocketClients.delete(client));
      socket.write(webSocketFrame(JSON.stringify(result.payload)));
    });
    await new Promise<void>((resolve, reject) => {
      this.#server!.once("error", reject);
      this.#server!.listen(port, host, () => resolve());
    });
    const address = this.#server.address();
    const actualPort = typeof address === "object" && address ? address.port : port;
    const visibleHost = host === "0.0.0.0" ? firstLanAddress() : host;
    this.#info = { url: `http://${visibleHost}:${actualPort}`, joinCode: this.joinCode };
    return this.#info;
  }

  getInfo(): TerminalServerInfo | null {
    return this.#info;
  }

  broadcast(snapshot = this.#snapshot()): void {
    for (const client of this.#clients) {
      const result = this.getTerminalPayload(client.roleId, snapshot);
      client.response.write(result.status === 200 ? sseEvent("snapshot", result.payload) : sseEvent("role-invalid", { error: result.error }));
    }
    for (const client of this.#webSocketClients) {
      const result = this.getTerminalPayload(client.roleId, snapshot);
      client.socket.write(webSocketFrame(JSON.stringify(result.status === 200 ? result.payload : { protocolVersion: 1, error: result.error })));
    }
  }

  close(): void {
    for (const client of this.#clients) client.response.end();
    this.#clients.clear();
    for (const client of this.#webSocketClients) client.socket.destroy();
    this.#webSocketClients.clear();
    this.#server?.close();
    this.#server = null;
    this.#info = null;
  }

  private getRoles(): TerminalRolesResponse {
    return {
      protocolVersion: 1,
      serverTime: Date.now(),
      roles: this.#config().roles.map(({ id, name, description }) => ({ id, name, description }))
    };
  }

  private getTerminalPayload(roleId: string | null, snapshot = this.#snapshot()):
    | { readonly status: 200; readonly payload: TerminalViewSnapshot }
    | { readonly status: 404 | 409; readonly error: "invalid_role" | "roles_empty" } {
    const config = this.#config();
    if (config.roles.length === 0) return { status: 409, error: "roles_empty" };
    const role = config.roles.find((candidate) => candidate.id === roleId);
    if (!role) return { status: 404, error: "invalid_role" };
    const currentIndex = snapshot.state.currentProgramIndex;
    const current = snapshot.programs[currentIndex]!;
    const next = snapshot.programs[currentIndex + 1] ?? null;
    return {
      status: 200,
      payload: {
        protocolVersion: 1,
        serverTime: Date.now(),
        role,
        show: {
          projectId: config.manifest.projectId,
          name: snapshot.showName,
          configurationRevision: config.configurationRevision
        },
        runtime: {
          runtimeId: snapshot.runtimeId,
          revision: snapshot.revision,
          currentProgramNumber: currentIndex + 1,
          totalPrograms: snapshot.programs.length,
          programStatus: snapshot.state.programStatus,
          elapsedMs: snapshot.state.elapsedMs,
          activeSince: snapshot.state.activeSince,
          currentProgram: terminalProgram(current, currentIndex + 1),
          nextProgram: next ? terminalProgram(next, currentIndex + 2) : null,
          programs: snapshot.programs.map((program, index) => terminalProgram(program, index + 1))
        },
        instructions: visibleInstructions(config.instructions, role.id, snapshot)
      }
    };
  }
}

function terminalProgram(program: RuntimeSnapshot["programs"][number], number: number): TerminalProgramSummary {
  return { id: program.id, number, name: program.name, expectedDurationMs: program.expectedDurationMs, estimatedDurationMs: getProgramEstimatedDurationMs(program), isEstimated: program.expectedDurationMs === null };
}

function firstLanAddress(): string {
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === "IPv4" && !address.internal) return address.address;
    }
  }
  return "127.0.0.1";
}

function visibleInstructions(instructions: readonly InstructionRecord[], roleId: string, snapshot: RuntimeSnapshot): readonly TerminalInstruction[] {
  const currentIndex = snapshot.state.currentProgramIndex;
  const currentId = snapshot.programs[currentIndex]?.id;
  const nextId = snapshot.programs[currentIndex + 1]?.id;
  const isActive = snapshot.state.programStatus === "PLAYING" || snapshot.state.programStatus === "PAUSED";
  return instructions.filter((instruction) => {
    if (instruction.roleId !== roleId) return false;
    if (instruction.triggerPhase === "PROGRAM_READY") return snapshot.state.programStatus === "READY" && instruction.programId === currentId;
    if (instruction.triggerPhase === "PROGRAM_ACTIVE") return isActive && instruction.programId === currentId;
    return isActive && instruction.programId === nextId;
  }).map((instruction) => {
    const sourceIndex = snapshot.programs.findIndex((program) => program.id === instruction.programId);
    const sourceProgram = snapshot.programs[sourceIndex];
    const sourceProgramNumber = sourceIndex + 1;
    const relation = sourceIndex === currentIndex ? "当前节目" : sourceIndex === currentIndex + 1 ? "下一节目" : "后续节目";
    const phaseLabel = instruction.triggerPhase === "PROGRAM_READY"
      ? "本节目候场"
      : instruction.triggerPhase === "PROGRAM_ACTIVE"
        ? "本节目运行时"
        : "上一节目运行时";
    return {
      ...instruction,
      sourceProgramNumber,
      sourceProgramName: sourceProgram?.name ?? "未知节目",
      sourceLabel: `来自节目 ${String(sourceProgramNumber).padStart(2, "0")}：${sourceProgram?.name ?? "未知节目"}（${relation}）`,
      phaseLabel
    };
  });
}

function writeJson(response: ServerResponse, status: number, payload: unknown, includeClock = false): void {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...(includeClock ? { "x-showos-server-time": String(Date.now()) } : {})
  });
  response.end(JSON.stringify(payload));
}

function sseEvent(event: string, payload: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
}

function webSocketFrame(payload: string): Buffer {
  const data = Buffer.from(payload, "utf8");
  if (data.length < 126) return Buffer.concat([Buffer.from([0x81, data.length]), data]);
  if (data.length < 65_536) {
    const header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(data.length, 2);
    return Buffer.concat([header, data]);
  }
  const header = Buffer.alloc(10);
  header[0] = 0x81;
  header[1] = 127;
  header.writeBigUInt64BE(BigInt(data.length), 2);
  return Buffer.concat([header, data]);
}
