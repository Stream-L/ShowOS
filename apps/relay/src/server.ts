import { randomUUID, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createRelayMessage, encodeSseEvent, normalizeRelayMessageInput, RELAY_PROTOCOL_VERSION, type RelayMessage, type RelayMessageInput } from "@showos/protocol";
import type { RelayChannelConfig, RelayConfig } from "./config.js";

const MAX_BODY_BYTES = 16 * 1024;
const HEARTBEAT_MS = 15_000;
const MAX_DEDUPLICATION_KEYS = 5_000;

export class RelayServer {
  readonly #config: RelayConfig;
  readonly #channels: Map<string, RelayChannelConfig>;
  readonly #subscribers = new Map<string, Set<ServerResponse>>();
  readonly #cooldowns = new Map<string, number>();
  readonly #deduplicationKeys = new Map<string, number>();
  #server: Server | null = null;
  #heartbeat: NodeJS.Timeout | null = null;

  constructor(config: RelayConfig) {
    this.#config = config;
    this.#channels = new Map(config.channels.map((channel) => [channel.id, channel]));
    for (const channel of config.channels) this.#subscribers.set(channel.id, new Set());
  }

  async listen(port = this.#config.port, host = this.#config.host): Promise<{ readonly url: string; readonly port: number }> {
    if (this.#server) throw new Error("Relay server is already listening.");
    this.#server = createServer((request, response) => void this.#handle(request, response));
    await new Promise<void>((resolve, reject) => {
      this.#server!.once("error", reject);
      this.#server!.listen(port, host, resolve);
    });
    this.#heartbeat = setInterval(() => this.#sendHeartbeats(), HEARTBEAT_MS);
    this.#heartbeat.unref();
    const address = this.#server.address();
    const actualPort = typeof address === "object" && address ? address.port : port;
    return { url: this.#config.publicBaseUrl ?? `http://${host === "0.0.0.0" ? "127.0.0.1" : host}:${actualPort}`, port: actualPort };
  }

  close(): void {
    if (this.#heartbeat) clearInterval(this.#heartbeat);
    this.#heartbeat = null;
    for (const subscribers of this.#subscribers.values()) {
      for (const response of subscribers) response.end();
      subscribers.clear();
    }
    this.#server?.close();
    this.#server = null;
  }

  subscriberCount(channelId: string): number {
    return this.#subscribers.get(channelId)?.size ?? 0;
  }

  async #handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
    if (request.method === "GET" && url.pathname === "/healthz") {
      writeJson(response, 200, { ok: true, protocolVersion: RELAY_PROTOCOL_VERSION, channels: this.#config.channels.map((channel) => ({ id: channel.id, subscribers: this.subscriberCount(channel.id) })) });
      return;
    }
    if (request.method === "GET" && url.pathname === "/") {
      writeJson(response, 200, { service: "ShowOS Barrage Relay", protocolVersion: RELAY_PROTOCOL_VERSION });
      return;
    }
    const audiencePage = /^\/c\/([^/]+)$/.exec(url.pathname);
    if (request.method === "GET" && audiencePage) {
      const channel = this.#channels.get(decodeURIComponent(audiencePage[1]!));
      if (!channel || !secretMatches(url.searchParams.get("code"), channel.audienceCode)) return writeJson(response, 404, { error: "channel_not_found" });
      writeHtml(response, audienceHtml(channel));
      return;
    }
    const route = /^\/v1\/channels\/([^/]+)\/(messages|ingest|events)$/.exec(url.pathname);
    if (!route) return writeJson(response, 404, { error: "not_found" });
    const channel = this.#channels.get(decodeURIComponent(route[1]!));
    if (!channel) return writeJson(response, 404, { error: "channel_not_found" });
    const action = route[2];
    if (request.method === "GET" && action === "events") {
      if (!bearerMatches(request, channel.subscribeToken)) return writeJson(response, 401, { error: "unauthorized" });
      this.#subscribe(channel.id, request, response);
      return;
    }
    if (request.method === "POST" && action === "messages") {
      if (!secretMatches(url.searchParams.get("code"), channel.audienceCode)) return writeJson(response, 401, { error: "invalid_code" });
      const sender = this.#senderAddress(request);
      const previous = this.#cooldowns.get(`${channel.id}:${sender}`) ?? 0;
      if (Date.now() - previous < channel.cooldownMs) return writeJson(response, 429, { error: "cooldown" });
      this.#cooldowns.set(`${channel.id}:${sender}`, Date.now());
      await this.#publishRequest(channel, request, response, "AUDIENCE_WEB");
      return;
    }
    if (request.method === "POST" && action === "ingest") {
      if (!bearerMatches(request, channel.publishToken)) return writeJson(response, 401, { error: "unauthorized" });
      await this.#publishRequest(channel, request, response);
      return;
    }
    writeJson(response, 405, { error: "method_not_allowed" });
  }

  async #publishRequest(channel: RelayChannelConfig, request: IncomingMessage, response: ServerResponse, forcedSource?: string): Promise<void> {
    let raw: string;
    try {
      raw = await readBody(request);
    } catch {
      return writeJson(response, 413, { error: "request_too_large" });
    }
    let input: RelayMessageInput;
    try {
      input = JSON.parse(raw) as RelayMessageInput;
    } catch {
      return writeJson(response, 400, { error: "invalid_json" });
    }
    const normalizedInput: RelayMessageInput = forcedSource ? { ...input, source: forcedSource } : input;
    const validation = normalizeRelayMessageInput(normalizedInput, channel.maxLength);
    if (!validation.ok) return writeJson(response, 422, { error: validation.reason });
    if (validation.sourceMessageId) {
      const key = `${channel.id}:${validation.source}:${validation.sourceMessageId}`;
      if (this.#deduplicationKeys.has(key)) return writeJson(response, 202, { accepted: true, duplicate: true, deliveredSubscribers: 0 });
      this.#deduplicationKeys.set(key, Date.now());
      if (this.#deduplicationKeys.size > MAX_DEDUPLICATION_KEYS) this.#deduplicationKeys.delete(this.#deduplicationKeys.keys().next().value!);
    }
    const message = createRelayMessage(channel.id, normalizedInput, new Date().toISOString(), randomUUID());
    const deliveredSubscribers = this.#publish(channel.id, message);
    writeJson(response, 202, { accepted: true, duplicate: false, messageId: message.messageId, deliveredSubscribers });
  }

  #subscribe(channelId: string, request: IncomingMessage, response: ServerResponse): void {
    response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "connection": "keep-alive",
      "x-accel-buffering": "no",
      "x-content-type-options": "nosniff"
    });
    response.write(encodeSseEvent({ protocolVersion: RELAY_PROTOCOL_VERSION, type: "heartbeat", sentAt: new Date().toISOString() }));
    const subscribers = this.#subscribers.get(channelId)!;
    subscribers.add(response);
    request.on("close", () => subscribers.delete(response));
  }

  #publish(channelId: string, message: RelayMessage): number {
    const subscribers = this.#subscribers.get(channelId)!;
    const payload = encodeSseEvent({ protocolVersion: RELAY_PROTOCOL_VERSION, type: "message", message });
    for (const response of [...subscribers]) {
      if (response.destroyed) subscribers.delete(response);
      else response.write(payload);
    }
    return subscribers.size;
  }

  #sendHeartbeats(): void {
    const payload = encodeSseEvent({ protocolVersion: RELAY_PROTOCOL_VERSION, type: "heartbeat", sentAt: new Date().toISOString() });
    for (const subscribers of this.#subscribers.values()) {
      for (const response of [...subscribers]) {
        if (response.destroyed) subscribers.delete(response);
        else response.write(payload);
      }
    }
  }

  #senderAddress(request: IncomingMessage): string {
    if (this.#config.trustProxy) return request.headers["x-forwarded-for"]?.toString().split(",")[0]?.trim() || request.socket.remoteAddress || "unknown";
    return request.socket.remoteAddress ?? "unknown";
  }
}

function secretMatches(actual: string | null, expected: string): boolean {
  if (!actual) return false;
  const actualBuffer = Buffer.from(actual);
  const expectedBuffer = Buffer.from(expected);
  return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);
}

function bearerMatches(request: IncomingMessage, expected: string): boolean {
  const header = request.headers.authorization;
  return typeof header === "string" && header.startsWith("Bearer ") && secretMatches(header.slice(7), expected);
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.byteLength;
    if (size > MAX_BODY_BYTES) throw new Error("request_too_large");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function writeJson(response: ServerResponse, status: number, payload: unknown): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" });
  response.end(JSON.stringify(payload));
}

function writeHtml(response: ServerResponse, html: string): void {
  response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" });
  response.end(html);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
}

function audienceHtml(channel: RelayChannelConfig): string {
  const channelId = JSON.stringify(channel.id);
  const channelName = escapeHtml(channel.name);
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${channelName} · ShowOS 弹幕</title><style>*{box-sizing:border-box}body{margin:0;background:#f4f6f5;color:#18221f;font-family:system-ui,"Microsoft YaHei",sans-serif}main{width:min(560px,100%);min-height:100vh;margin:auto;padding:32px 20px}header{border-bottom:1px solid #d5ddda;padding-bottom:18px}h1{margin:0;font-size:24px}header p,.privacy{color:#687672;font-size:13px;line-height:1.6}.form{display:grid;gap:15px;margin-top:26px}label{display:grid;gap:7px;color:#45534f;font-size:13px;font-weight:700}input,textarea,button{font:inherit}input,textarea{width:100%;border:1px solid #afbbb7;border-radius:5px;background:#fff;padding:12px}textarea{min-height:132px;resize:vertical}button{height:46px;border:0;border-radius:5px;background:#147d62;color:#fff;font-weight:800}button:disabled{opacity:.5}.meta{display:flex;justify-content:space-between;color:#71807a;font-size:12px}.result{min-height:48px;margin-top:18px;border-left:3px solid #9aa7a2;padding:10px 12px;background:#e8ecea}.good{border-color:#1b9b77;color:#146b55}.bad{border-color:#d46b61;color:#9d332c}</style></head><body><main><header><h1>${channelName}</h1><p>消息通过公网转发到现场 ShowOS，由中控决定是否显示。</p></header><section class="form"><label>昵称（可选）<input id="name" maxlength="40" autocomplete="nickname"></label><label>弹幕内容<textarea id="text" maxlength="${channel.maxLength}" placeholder="输入想发送到现场大屏的内容"></textarea></label><div class="meta"><span>最多 ${channel.maxLength} 字</span><span id="count">0 / ${channel.maxLength}</span></div><button id="send" disabled>发送弹幕</button></section><div id="result" class="result">等待发送</div><p class="privacy">请勿发送个人联系方式或敏感信息。消息不会在 VPS 上长期保存。</p></main><script>const channel=${channelId},params=new URLSearchParams(location.search),code=params.get('code')||'',text=document.querySelector('#text'),name=document.querySelector('#name'),send=document.querySelector('#send'),result=document.querySelector('#result'),count=document.querySelector('#count'),max=${channel.maxLength};function update(){const n=Array.from(text.value).length;count.textContent=n+' / '+max;send.disabled=!n||n>max||!code}function show(value,ok){result.textContent=value;result.className='result '+(ok?'good':'bad')}text.addEventListener('input',update);send.addEventListener('click',async()=>{send.disabled=true;try{const response=await fetch('/v1/channels/'+encodeURIComponent(channel)+'/messages?code='+encodeURIComponent(code),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text:text.value,displayName:name.value})});const payload=await response.json();if(!response.ok){show({cooldown:'发送太快，请稍后再试',empty:'请输入弹幕内容',too_long:'内容超过长度限制',invalid_code:'访问码无效'}[payload.error]||'发送失败',false);return}show(payload.deliveredSubscribers>0?'发送成功，已转发到现场':'发送成功，现场暂未连接',true);text.value=''}catch{show('暂时无法连接弹幕服务',false)}finally{update()}});update();</script></body></html>`;
}
