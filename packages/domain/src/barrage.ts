export type BarrageOutputTarget = "MAIN" | "SECONDARY" | "BOTH";

export interface BarrageConfig {
  readonly internalServiceEnabled: boolean;
  readonly layerMode: "NATIVE" | "HTML";
  readonly htmlLayerPath: string;
  readonly maxLength: number;
  readonly blockedWords: readonly string[];
  readonly cooldownMs: number;
  readonly allowAnonymous: boolean;
  readonly outputTarget: BarrageOutputTarget;
  readonly fontSizePx: number;
  readonly opacity: number;
  readonly speedSeconds: number;
}

export const DEFAULT_BARRAGE_CONFIG: BarrageConfig = {
  internalServiceEnabled: false,
  layerMode: "NATIVE",
  htmlLayerPath: "",
  maxLength: 40,
  blockedWords: [],
  cooldownMs: 3_000,
  allowAnonymous: true,
  outputTarget: "MAIN",
  fontSizePx: 36,
  opacity: 0.92,
  speedSeconds: 10
};

export interface BarrageMessage {
  readonly id: string;
  readonly source: "AUDIENCE_WEB" | "RELAY";
  readonly text: string;
  readonly displayName: string | null;
  readonly receivedAt: string;
}

export interface BarrageSnapshot {
  readonly revision: number;
  readonly displayEnabled: boolean;
  readonly generation: number;
  readonly config: BarrageConfig;
  readonly messages: readonly BarrageMessage[];
}

export interface BarrageControlEvent {
  readonly id: string;
  readonly runtimeId: string;
  readonly revision: number;
  readonly type: BarrageCommand["type"];
  readonly occurredAt: string;
  readonly actor: "OPERATOR";
}

export type BarrageCommand =
  | { readonly type: "SHOW" }
  | { readonly type: "HIDE" }
  | { readonly type: "CLEAR" }
  | { readonly type: "UPDATE_VISUALS"; readonly fontSizePx: number; readonly opacity: number; readonly speedSeconds: number };

export type BarrageTextValidation =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: "empty" | "too_long" | "blocked_word" };

export function validateBarrageText(config: BarrageConfig, input: string): BarrageTextValidation {
  const text = input.replace(/\s+/g, " ").trim();
  if (!text) return { ok: false, reason: "empty" };
  if (Array.from(text).length > config.maxLength) return { ok: false, reason: "too_long" };
  const normalized = text.toLocaleLowerCase();
  if (config.blockedWords.some((word) => word.trim() && normalized.includes(word.trim().toLocaleLowerCase()))) {
    return { ok: false, reason: "blocked_word" };
  }
  return { ok: true, text };
}

export function normalizeBarrageConfig(input: unknown): BarrageConfig {
  const config = typeof input === "object" && input !== null ? input as Partial<BarrageConfig> : {};
  const maxLength = typeof config.maxLength === "number" && Number.isFinite(config.maxLength) ? config.maxLength : DEFAULT_BARRAGE_CONFIG.maxLength;
  const cooldownMs = typeof config.cooldownMs === "number" && Number.isFinite(config.cooldownMs) ? config.cooldownMs : DEFAULT_BARRAGE_CONFIG.cooldownMs;
  const fontSizePx = typeof config.fontSizePx === "number" && Number.isFinite(config.fontSizePx) ? config.fontSizePx : DEFAULT_BARRAGE_CONFIG.fontSizePx;
  const opacity = typeof config.opacity === "number" && Number.isFinite(config.opacity) ? config.opacity : DEFAULT_BARRAGE_CONFIG.opacity;
  const speedSeconds = typeof config.speedSeconds === "number" && Number.isFinite(config.speedSeconds) ? config.speedSeconds : DEFAULT_BARRAGE_CONFIG.speedSeconds;
  const outputTarget = config.outputTarget;
  return {
    internalServiceEnabled: config.internalServiceEnabled === true,
    layerMode: config.layerMode === "HTML" ? "HTML" : "NATIVE",
    htmlLayerPath: typeof config.htmlLayerPath === "string" && !config.htmlLayerPath.includes("..") ? config.htmlLayerPath.replaceAll("\\", "/").slice(0, 512) : "",
    maxLength: Math.min(200, Math.max(1, Math.round(maxLength))),
    blockedWords: [...new Set((Array.isArray(config.blockedWords) ? config.blockedWords : []).filter((word): word is string => typeof word === "string").map((word) => word.trim()).filter(Boolean))].slice(0, 500),
    cooldownMs: Math.min(60_000, Math.max(0, Math.round(cooldownMs))),
    allowAnonymous: typeof config.allowAnonymous === "boolean" ? config.allowAnonymous : DEFAULT_BARRAGE_CONFIG.allowAnonymous,
    outputTarget: outputTarget === "MAIN" || outputTarget === "SECONDARY" || outputTarget === "BOTH" ? outputTarget : "MAIN",
    fontSizePx: Math.min(96, Math.max(16, Math.round(fontSizePx))),
    opacity: Math.min(1, Math.max(0.1, opacity)),
    speedSeconds: Math.min(30, Math.max(3, speedSeconds))
  };
}
