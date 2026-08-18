export interface RelayChannelConfig {
  readonly id: string;
  readonly name: string;
  readonly audienceCode: string;
  readonly publishToken: string;
  readonly subscribeToken: string;
  readonly maxLength: number;
  readonly cooldownMs: number;
}

export interface RelayConfig {
  readonly host: string;
  readonly port: number;
  readonly publicBaseUrl: string | null;
  readonly trustProxy: boolean;
  readonly channels: readonly RelayChannelConfig[];
}

function requiredSecret(value: unknown, name: string): string {
  if (typeof value !== "string" || value.length < 16) throw new Error(`${name} must contain at least 16 characters.`);
  return value;
}

export function normalizeChannelConfig(input: unknown): RelayChannelConfig {
  if (typeof input !== "object" || input === null) throw new Error("Relay channel configuration must be an object.");
  const source = input as Record<string, unknown>;
  const id = typeof source.id === "string" ? source.id.trim() : "";
  if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(id)) throw new Error("Relay channel id is invalid.");
  const name = typeof source.name === "string" && source.name.trim() ? source.name.trim().slice(0, 80) : id;
  const maxLength = typeof source.maxLength === "number" && Number.isFinite(source.maxLength) ? Math.min(500, Math.max(1, Math.round(source.maxLength))) : 200;
  const cooldownMs = typeof source.cooldownMs === "number" && Number.isFinite(source.cooldownMs) ? Math.min(60_000, Math.max(0, Math.round(source.cooldownMs))) : 3_000;
  return {
    id,
    name,
    audienceCode: requiredSecret(source.audienceCode, "audienceCode"),
    publishToken: requiredSecret(source.publishToken, "publishToken"),
    subscribeToken: requiredSecret(source.subscribeToken, "subscribeToken"),
    maxLength,
    cooldownMs
  };
}

export function loadRelayConfig(environment: NodeJS.ProcessEnv = process.env): RelayConfig {
  const rawChannels = environment.SHOWOS_RELAY_CHANNELS_JSON;
  if (!rawChannels) throw new Error("SHOWOS_RELAY_CHANNELS_JSON is required.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawChannels);
  } catch {
    throw new Error("SHOWOS_RELAY_CHANNELS_JSON must be valid JSON.");
  }
  if (!Array.isArray(parsed) || parsed.length === 0) throw new Error("At least one relay channel is required.");
  const channels = parsed.map(normalizeChannelConfig);
  if (new Set(channels.map((channel) => channel.id)).size !== channels.length) throw new Error("Relay channel ids must be unique.");
  const port = Number(environment.PORT ?? 17850);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error("PORT is invalid.");
  const publicBaseUrl = environment.SHOWOS_RELAY_PUBLIC_BASE_URL?.replace(/\/$/, "") || null;
  return { host: environment.HOST || "0.0.0.0", port, publicBaseUrl, trustProxy: environment.SHOWOS_RELAY_TRUST_PROXY === "true", channels };
}
