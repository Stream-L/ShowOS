import { describe, expect, it } from "vitest";
import { DEFAULT_BARRAGE_CONFIG, normalizeBarrageConfig, validateBarrageText } from "./barrage.js";

describe("barrage policy", () => {
  it("normalizes whitespace and rejects blocked content", () => {
    expect(validateBarrageText(DEFAULT_BARRAGE_CONFIG, "  晚会   加油  ")).toEqual({ ok: true, text: "晚会 加油" });
    expect(validateBarrageText({ ...DEFAULT_BARRAGE_CONFIG, blockedWords: ["广告"] }, "这是广告内容")).toEqual({ ok: false, reason: "blocked_word" });
  });

  it("counts Unicode characters and clamps unsafe configuration", () => {
    expect(validateBarrageText({ ...DEFAULT_BARRAGE_CONFIG, maxLength: 2 }, "晚会姬")).toEqual({ ok: false, reason: "too_long" });
    expect(normalizeBarrageConfig({ ...DEFAULT_BARRAGE_CONFIG, maxLength: 0, opacity: 3, fontSizePx: 500 })).toMatchObject({ maxLength: 1, opacity: 1, fontSizePx: 96 });
  });

  it("defaults the internal service off and validates HTML layer paths", () => {
    expect(normalizeBarrageConfig({})).toMatchObject({ internalServiceEnabled: false, layerMode: "NATIVE", htmlLayerPath: "" });
    expect(normalizeBarrageConfig({ layerMode: "HTML", htmlLayerPath: "widgets\\barrage.html" })).toMatchObject({ layerMode: "HTML", htmlLayerPath: "widgets/barrage.html" });
    expect(normalizeBarrageConfig({ layerMode: "HTML", htmlLayerPath: "../outside.html" }).htmlLayerPath).toBe("");
  });
});
