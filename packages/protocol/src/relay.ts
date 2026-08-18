export const RELAY_PROTOCOL_VERSION = 1 as const;

export interface RelayMessage {
  readonly protocolVersion: typeof RELAY_PROTOCOL_VERSION;
  readonly messageId: string;
  readonly channelId: string;
  readonly source: string;
  readonly sourceMessageId: string | null;
  readonly text: string;
  readonly displayName: string | null;
  readonly receivedAt: string;
}

export interface RelayMessageInput {
  readonly text: unknown;
  readonly displayName?: unknown;
  readonly source?: unknown;
  readonly sourceMessageId?: unknown;
}

export type RelayEvent =
  | { readonly protocolVersion: typeof RELAY_PROTOCOL_VERSION; readonly type: "message"; readonly message: RelayMessage }
  | { readonly protocolVersion: typeof RELAY_PROTOCOL_VERSION; readonly type: "heartbeat"; readonly sentAt: string };

export type RelayMessageValidation =
  | { readonly ok: true; readonly text: string; readonly displayName: string | null; readonly source: string; readonly sourceMessageId: string | null }
  | { readonly ok: false; readonly reason: "invalid_json" | "empty" | "too_long" | "invalid_source" };

export function normalizeRelayMessageInput(input: RelayMessageInput, maxLength = 500): RelayMessageValidation {
  if (typeof input.text !== "string") return { ok: false, reason: "empty" };
  const text = input.text.replace(/\s+/g, " ").trim();
  if (!text) return { ok: false, reason: "empty" };
  if (Array.from(text).length > Math.min(500, Math.max(1, Math.round(maxLength)))) return { ok: false, reason: "too_long" };
  const source = typeof input.source === "string" ? input.source.trim().slice(0, 40) : "ADAPTER";
  if (!source || !/^[A-Za-z0-9_.:-]+$/.test(source)) return { ok: false, reason: "invalid_source" };
  const displayName = typeof input.displayName === "string" ? input.displayName.trim().slice(0, 40) : "";
  const sourceMessageId = typeof input.sourceMessageId === "string" ? input.sourceMessageId.trim().slice(0, 160) : "";
  return { ok: true, text, displayName: displayName || null, source, sourceMessageId: sourceMessageId || null };
}

export function createRelayMessage(channelId: string, input: RelayMessageInput, now: string, messageId: string): RelayMessage {
  const validation = normalizeRelayMessageInput(input);
  if (!validation.ok) throw new Error(`Invalid relay message: ${validation.reason}`);
  if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(channelId)) throw new Error("Invalid relay channel id.");
  return { protocolVersion: RELAY_PROTOCOL_VERSION, messageId, channelId, source: validation.source, sourceMessageId: validation.sourceMessageId, text: validation.text, displayName: validation.displayName, receivedAt: now };
}

export function parseRelayMessage(value: unknown): RelayMessage | null {
  if (typeof value !== "object" || value === null) return null;
  const message = value as Partial<RelayMessage>;
  if (message.protocolVersion !== RELAY_PROTOCOL_VERSION || typeof message.messageId !== "string" || typeof message.channelId !== "string" || typeof message.source !== "string" || typeof message.text !== "string" || typeof message.receivedAt !== "string") return null;
  if (message.sourceMessageId !== null && typeof message.sourceMessageId !== "string") return null;
  if (message.displayName !== null && typeof message.displayName !== "string") return null;
  return {
    protocolVersion: RELAY_PROTOCOL_VERSION,
    messageId: message.messageId,
    channelId: message.channelId,
    source: message.source,
    sourceMessageId: message.sourceMessageId ?? null,
    text: message.text,
    displayName: message.displayName ?? null,
    receivedAt: message.receivedAt
  };
}

export function encodeSseEvent(event: RelayEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}
