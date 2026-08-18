import { parseRelayMessage, RELAY_PROTOCOL_VERSION, type RelayEvent, type RelayMessage } from "@showos/protocol";

export interface RelayClientConfig {
  readonly baseUrl: string;
  readonly channelId: string;
  readonly subscribeToken: string;
}

export type RelayConnectionStatus = "DISABLED" | "CONNECTING" | "CONNECTED" | "RECONNECTING" | "STOPPED";

export interface RelayConnectionInfo {
  readonly configured: boolean;
  readonly status: RelayConnectionStatus;
  readonly baseUrl: string | null;
  readonly channelId: string | null;
  readonly error: string | null;
}

export function readRelayClientConfig(argumentsList: readonly string[], environment: NodeJS.ProcessEnv): RelayClientConfig | null {
  const argument = (name: string): string | undefined => argumentsList.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3);
  const baseUrl = argument("relay-url") || environment.SHOWOS_RELAY_URL;
  const channelId = argument("relay-channel") || environment.SHOWOS_RELAY_CHANNEL;
  const subscribeToken = argument("relay-token") || environment.SHOWOS_RELAY_SUBSCRIBE_TOKEN;
  if (!baseUrl && !channelId && !subscribeToken) return null;
  if (!baseUrl || !channelId || !subscribeToken) throw new Error("Relay configuration requires URL, channel, and subscribe token.");
  const normalizedUrl = new URL(baseUrl);
  if (normalizedUrl.protocol !== "https:" && normalizedUrl.hostname !== "127.0.0.1" && normalizedUrl.hostname !== "localhost") throw new Error("ShowOS relay requires HTTPS outside localhost.");
  if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(channelId)) throw new Error("Relay channel id is invalid.");
  if (subscribeToken.length < 16) throw new Error("Relay subscribe token is too short.");
  return { baseUrl: normalizedUrl.toString().replace(/\/$/, ""), channelId, subscribeToken };
}

export class RelayClient {
  readonly #config: RelayClientConfig;
  readonly #onMessage: (message: RelayMessage) => void;
  readonly #onStatus: (status: RelayConnectionStatus) => void;
  #controller: AbortController | null = null;
  #running: Promise<void> | null = null;

  constructor(config: RelayClientConfig, onMessage: (message: RelayMessage) => void, onStatus: (status: RelayConnectionStatus) => void = () => undefined) {
    this.#config = config;
    this.#onMessage = onMessage;
    this.#onStatus = onStatus;
  }

  start(): void {
    if (this.#running) return;
    this.#controller = new AbortController();
    this.#running = this.#run(this.#controller.signal).finally(() => { this.#running = null; });
  }

  stop(): void {
    this.#controller?.abort();
    this.#controller = null;
    this.#onStatus("STOPPED");
  }

  async #run(signal: AbortSignal): Promise<void> {
    let attempt = 0;
    while (!signal.aborted) {
      this.#onStatus(attempt === 0 ? "CONNECTING" : "RECONNECTING");
      try {
        await this.#connect(signal);
        attempt = 0;
      } catch (error) {
        if (signal.aborted) break;
        console.warn(`ShowOS relay disconnected: ${error instanceof Error ? error.message : String(error)}`);
        attempt += 1;
      }
      if (!signal.aborted) await wait(Math.min(30_000, 1_000 * 2 ** Math.min(attempt, 5)), signal);
    }
  }

  async #connect(signal: AbortSignal): Promise<void> {
    const url = `${this.#config.baseUrl}/v1/channels/${encodeURIComponent(this.#config.channelId)}/events`;
    const response = await fetch(url, { headers: { authorization: `Bearer ${this.#config.subscribeToken}`, accept: "text/event-stream" }, signal });
    if (!response.ok || !response.body) throw new Error(`Relay subscription failed with HTTP ${response.status}.`);
    this.#onStatus("CONNECTED");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (!signal.aborted) {
      const result = await reader.read();
      if (result.done) throw new Error("Relay subscription ended.");
      buffer += decoder.decode(result.value, { stream: true }).replace(/\r\n/g, "\n");
      let separator = buffer.indexOf("\n\n");
      while (separator >= 0) {
        const block = buffer.slice(0, separator);
        buffer = buffer.slice(separator + 2);
        this.#handleBlock(block);
        separator = buffer.indexOf("\n\n");
      }
    }
  }

  #handleBlock(block: string): void {
    const data = block.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
    if (!data) return;
    let event: RelayEvent;
    try {
      event = JSON.parse(data) as RelayEvent;
    } catch {
      return;
    }
    if (event.protocolVersion !== RELAY_PROTOCOL_VERSION || event.type !== "message") return;
    const message = parseRelayMessage(event.message);
    if (message && message.channelId === this.#config.channelId) this.#onMessage(message);
  }
}

async function wait(milliseconds: number, signal: AbortSignal): Promise<void> {
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, milliseconds);
    signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
  });
}
