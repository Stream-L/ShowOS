import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { networkInterfaces } from "node:os";
import {
  normalizeBarrageConfig,
  validateBarrageText,
  type BarrageCommand,
  type BarrageConfig,
  type BarrageControlEvent,
  type BarrageMessage,
  type BarrageSnapshot
} from "@showos/domain";
import type { RelayMessage } from "@showos/protocol";

export interface BarrageServerInfo {
  readonly url: string;
  readonly audienceUrl: string;
  readonly joinCode: string;
}

const MAX_BODY_BYTES = 8 * 1024;
const MAX_VISIBLE_MESSAGES = 40;

const AUDIENCE_HTML = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ShowOS 现场弹幕</title><style>
*{box-sizing:border-box}body{margin:0;background:#f3f5f4;color:#17201e;font-family:system-ui,"Microsoft YaHei",sans-serif}main{width:min(560px,100%);min-height:100vh;margin:auto;padding:28px 20px}header{border-bottom:1px solid #cfd7d3;padding-bottom:18px}header b{font-size:22px}header span{display:block;margin-top:6px;color:#66736f;font-size:13px}.form{display:grid;gap:15px;margin-top:28px}label{display:grid;gap:7px;color:#45514d;font-size:13px;font-weight:700}input,textarea,button{font:inherit}input,textarea{width:100%;border:1px solid #aebbb6;border-radius:5px;background:#fff;padding:12px;color:#17201e}textarea{min-height:128px;resize:vertical}button{height:46px;border:0;border-radius:5px;background:#147d62;color:#fff;font-weight:800;cursor:pointer}button:disabled{opacity:.5;cursor:not-allowed}.meta{display:flex;justify-content:space-between;color:#71807a;font-size:12px}.result{min-height:48px;margin-top:18px;border-left:3px solid #9aa7a2;padding:10px 12px;background:#e8ecea;color:#45514d}.result.good{border-color:#1b9b77;color:#146b55}.result.bad{border-color:#d46b61;color:#9d332c}.privacy{margin-top:20px;color:#77857f;font-size:12px;line-height:1.6}
</style></head><body><main><header><b>ShowOS 现场弹幕</b><span>消息通过现场局域网发送，由中控决定是否上屏。</span></header><section class="form"><label>加入码<input id="code" maxlength="6" autocomplete="off"></label><label>昵称（可选）<input id="name" maxlength="20" autocomplete="nickname"></label><label>弹幕内容<textarea id="text" maxlength="200" placeholder="输入想发送到现场大屏的内容"></textarea></label><div class="meta"><span id="limit">最多 40 字</span><span id="count">0 / 40</span></div><button id="send">发送弹幕</button></section><div id="result" class="result">等待发送</div><p class="privacy">请勿发送个人联系方式或敏感信息。发送频率和内容长度由现场中控设置。</p></main><script>
const q=s=>document.querySelector(s),params=new URLSearchParams(location.search),code=q('#code'),name=q('#name'),text=q('#text'),send=q('#send'),result=q('#result'),limit=q('#limit'),count=q('#count');code.value=params.get('code')||'';let maxLength=40;function updateCount(){const length=Array.from(text.value).length;count.textContent=length+' / '+maxLength;send.disabled=length===0||length>maxLength||!code.value.trim();}async function load(){if(!code.value.trim())return;try{const response=await fetch('/api/config?code='+encodeURIComponent(code.value.trim().toUpperCase()));if(!response.ok)return;const payload=await response.json();maxLength=payload.maxLength;limit.textContent='最多 '+maxLength+' 字';text.maxLength=Math.max(200,maxLength);updateCount();}catch{}}function show(message,ok){result.textContent=message;result.className='result '+(ok?'good':'bad');}text.addEventListener('input',updateCount);code.addEventListener('input',()=>{updateCount();void load();});send.addEventListener('click',async()=>{send.disabled=true;try{const response=await fetch('/api/messages?code='+encodeURIComponent(code.value.trim().toUpperCase()),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text:text.value,displayName:name.value})});const payload=await response.json();if(!response.ok){show({empty:'请输入弹幕内容',too_long:'内容超过长度限制',blocked_word:'内容包含屏蔽词',cooldown:'发送太快，请稍后再试',name_required:'请填写昵称',invalid_code:'加入码无效'}[payload.error]||'发送失败',false);return;}show(payload.displayed?'发送成功，已提交到大屏':'发送成功，中控当前隐藏弹幕',true);text.value='';}catch{show('无法连接 ShowOS，请确认处于同一局域网',false);}finally{updateCount();}});void load();updateCount();
</script></body></html>`;

export class BarrageServer {
  readonly joinCode = randomBytes(3).toString("hex").toUpperCase();
  readonly #cooldowns = new Map<string, number>();
  readonly #onSnapshot: (snapshot: BarrageSnapshot) => void;
  readonly #beforeControl: ((event: BarrageControlEvent) => void) | null;
  readonly #getRuntimeId: () => string;
  #server: Server | null = null;
  #info: BarrageServerInfo | null = null;
  #snapshot: BarrageSnapshot;

  constructor(config: BarrageConfig, onSnapshot: (snapshot: BarrageSnapshot) => void, beforeControl?: (event: BarrageControlEvent) => void, getRuntimeId: () => string = () => "runtime-current") {
    this.#onSnapshot = onSnapshot;
    this.#beforeControl = beforeControl ?? null;
    this.#getRuntimeId = getRuntimeId;
    this.#snapshot = { revision: 0, displayEnabled: false, generation: 0, config: normalizeBarrageConfig(config), messages: [] };
  }

  getInfo(): BarrageServerInfo | null {
    return this.#info;
  }

  getSnapshot(): BarrageSnapshot {
    return this.#snapshot;
  }

  resetForProject(config: BarrageConfig): void {
    this.#cooldowns.clear();
    this.#snapshot = {
      revision: this.#snapshot.revision + 1,
      generation: this.#snapshot.generation + 1,
      displayEnabled: false,
      config: normalizeBarrageConfig(config),
      messages: []
    };
    this.#publish();
  }

  updateConfig(config: BarrageConfig): BarrageSnapshot {
    this.#snapshot = { ...this.#snapshot, revision: this.#snapshot.revision + 1, config: normalizeBarrageConfig(config) };
    this.#publish();
    return this.#snapshot;
  }

  receiveRelayMessage(input: RelayMessage): { readonly accepted: boolean; readonly displayed: boolean; readonly reason?: string } {
    const validation = validateBarrageText(this.#snapshot.config, input.text);
    if (!validation.ok) return { accepted: false, displayed: false, reason: validation.reason };
    const displayName = input.displayName?.trim().slice(0, 40) || "";
    if (!this.#snapshot.config.allowAnonymous && !displayName) return { accepted: false, displayed: false, reason: "name_required" };
    const senderKey = `relay:${input.source}:${input.sourceMessageId ?? (displayName || input.messageId)}`;
    const now = Date.now();
    const previous = this.#cooldowns.get(senderKey) ?? 0;
    if (now - previous < this.#snapshot.config.cooldownMs) return { accepted: false, displayed: false, reason: "cooldown" };
    this.#cooldowns.set(senderKey, now);
    const message: BarrageMessage = { id: `relay:${input.messageId}`, source: "RELAY", text: validation.text, displayName: displayName || null, receivedAt: Number.isFinite(Date.parse(input.receivedAt)) ? input.receivedAt : new Date(now).toISOString() };
    const displayed = this.#snapshot.displayEnabled;
    if (displayed) {
      this.#snapshot = { ...this.#snapshot, revision: this.#snapshot.revision + 1, messages: [...this.#snapshot.messages, message].slice(-MAX_VISIBLE_MESSAGES) };
      this.#publish();
    }
    return { accepted: true, displayed };
  }

  dispatch(command: BarrageCommand): BarrageSnapshot {
    const nextRevision = this.#snapshot.revision + 1;
    const nextSnapshot = this.#nextSnapshot(command, nextRevision);
    this.#beforeControl?.({
      id: randomUUID(),
      runtimeId: this.#getRuntimeId(),
      revision: nextRevision,
      type: command.type,
      occurredAt: new Date().toISOString(),
      actor: "OPERATOR"
    });
    this.#snapshot = nextSnapshot;
    this.#publish();
    return this.#snapshot;
  }

  #nextSnapshot(command: BarrageCommand, nextRevision: number): BarrageSnapshot {
    if (command.type === "SHOW") {
      return { ...this.#snapshot, revision: nextRevision, displayEnabled: true, generation: this.#snapshot.generation + 1, messages: [] };
    } else if (command.type === "HIDE") {
      return { ...this.#snapshot, revision: nextRevision, displayEnabled: false, generation: this.#snapshot.generation + 1, messages: [] };
    } else if (command.type === "CLEAR") {
      return { ...this.#snapshot, revision: nextRevision, generation: this.#snapshot.generation + 1, messages: [] };
    } else {
      const config = normalizeBarrageConfig({ ...this.#snapshot.config, fontSizePx: command.fontSizePx, opacity: command.opacity, speedSeconds: command.speedSeconds });
      return { ...this.#snapshot, revision: nextRevision, config };
    }
  }

  async listen(host = "127.0.0.1", port = 17650): Promise<BarrageServerInfo> {
    if (this.#info) return this.#info;
    this.#server = createServer((request, response) => void this.#handle(request, response));
    await new Promise<void>((resolve, reject) => {
      this.#server!.once("error", reject);
      this.#server!.listen(port, host, resolve);
    });
    const address = this.#server.address();
    const actualPort = typeof address === "object" && address ? address.port : port;
    const visibleHost = host === "0.0.0.0" ? firstLanAddress() : host;
    const url = `http://${visibleHost}:${actualPort}`;
    this.#info = { url, audienceUrl: `${url}/?code=${this.joinCode}`, joinCode: this.joinCode };
    return this.#info;
  }

  close(): void {
    this.#server?.close();
    this.#server = null;
    this.#info = null;
    this.#cooldowns.clear();
  }

  async #handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
    if (url.pathname === "/") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      response.end(AUDIENCE_HTML);
      return;
    }
    if (url.pathname === "/health") {
      writeJson(response, 200, { ok: true });
      return;
    }
    if (url.searchParams.get("code") !== this.joinCode) {
      writeJson(response, 401, { error: "invalid_code" });
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/config") {
      writeJson(response, 200, { maxLength: this.#snapshot.config.maxLength, allowAnonymous: this.#snapshot.config.allowAnonymous, displayEnabled: this.#snapshot.displayEnabled });
      return;
    }
    if (request.method === "POST" && url.pathname === "/api/messages") {
      await this.#receiveMessage(request, response);
      return;
    }
    writeJson(response, 404, { error: "not_found" });
  }

  async #receiveMessage(request: IncomingMessage, response: ServerResponse): Promise<void> {
    let raw: string;
    try {
      raw = await readBody(request);
    } catch {
      writeJson(response, 413, { error: "request_too_large" });
      return;
    }
    let input: { text?: unknown; displayName?: unknown };
    try {
      input = JSON.parse(raw) as { text?: unknown; displayName?: unknown };
    } catch {
      writeJson(response, 400, { error: "invalid_json" });
      return;
    }
    const validation = validateBarrageText(this.#snapshot.config, typeof input.text === "string" ? input.text : "");
    if (!validation.ok) {
      writeJson(response, 422, { error: validation.reason });
      return;
    }
    const sender = request.socket.remoteAddress ?? "unknown";
    const now = Date.now();
    const previous = this.#cooldowns.get(sender) ?? 0;
    if (now - previous < this.#snapshot.config.cooldownMs) {
      writeJson(response, 429, { error: "cooldown" });
      return;
    }
    this.#cooldowns.set(sender, now);
    const displayName = typeof input.displayName === "string" ? input.displayName.trim().slice(0, 20) : "";
    if (!this.#snapshot.config.allowAnonymous && !displayName) {
      writeJson(response, 422, { error: "name_required" });
      return;
    }
    const message: BarrageMessage = { id: randomUUID(), source: "AUDIENCE_WEB", text: validation.text, displayName: displayName || null, receivedAt: new Date(now).toISOString() };
    const displayed = this.#snapshot.displayEnabled;
    if (displayed) {
      this.#snapshot = { ...this.#snapshot, revision: this.#snapshot.revision + 1, messages: [...this.#snapshot.messages, message].slice(-MAX_VISIBLE_MESSAGES) };
      this.#publish();
    }
    writeJson(response, 201, { accepted: true, displayed, messageId: message.id });
  }

  #publish(): void {
    this.#onSnapshot(this.#snapshot);
  }
}

function firstLanAddress(): string {
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === "IPv4" && !address.internal) return address.address;
    }
  }
  return "127.0.0.1";
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.byteLength;
    if (size > MAX_BODY_BYTES) throw new Error("body_too_large");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function writeJson(response: ServerResponse, status: number, payload: unknown): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  response.end(JSON.stringify(payload));
}
