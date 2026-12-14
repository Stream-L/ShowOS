import { describe, expect, it } from "vitest";
import { DEFAULT_BARRAGE_CONFIG, MAX_BARRAGE_BLOCKED_WORDS, normalizeBarrageConfig, normalizeBilibiliRoomId, validateBarrageText } from "./barrage.js";

describe("barrage policy", () => {
  it("normalizes whitespace and rejects blocked content", () => {
    expect(validateBarrageText(DEFAULT_BARRAGE_CONFIG, "  晚会   加油  ")).toEqual({ ok: true, text: "晚会 加油" });
    expect(validateBarrageText({ ...DEFAULT_BARRAGE_CONFIG, blockedWords: ["广告"] }, "这是广告内容")).toEqual({ ok: false, reason: "blocked_word" });
  });

  it("matches literal substrings with overlapping prefixes and keeps large dictionaries intact", () => {
    const supplied = Array.from({ length: 687 }, (_, index) => `词条#${index.toString().padStart(3, "0")}`);
    const config = normalizeBarrageConfig({ blockedWords: [" ABCq ", "Bc", "bcz", "🎉", "[literal]", ...supplied] });
    expect(config.blockedWords).toHaveLength(692);
    for (const text of ["ABCD", "晚会🎉", "这是[Literal]", "词条#686"]) {
      expect(validateBarrageText(config, text)).toEqual({ ok: false, reason: "blocked_word" });
    }
    expect(validateBarrageText(config, "晚会加油")).toEqual({ ok: true, text: "晚会加油" });
    expect(validateBarrageText({ ...config, blockedWordsEnabled: false }, "晚会🎉")).toEqual({ ok: true, text: "晚会🎉" });
    expect(validateBarrageText({ ...config, blockedWordsEnabled: false }, "   ")).toEqual({ ok: false, reason: "empty" });
    const overLimit = Array.from({ length: MAX_BARRAGE_BLOCKED_WORDS + 1 }, (_, index) => String(index));
    expect(normalizeBarrageConfig({ blockedWords: overLimit }).blockedWords).toHaveLength(MAX_BARRAGE_BLOCKED_WORDS);
  });

  it("counts Unicode characters and clamps unsafe configuration", () => {
    expect(validateBarrageText({ ...DEFAULT_BARRAGE_CONFIG, maxLength: 2 }, "晚会姬")).toEqual({ ok: false, reason: "too_long" });
    expect(normalizeBarrageConfig({ ...DEFAULT_BARRAGE_CONFIG, maxLength: 0, opacity: 3, fontSizePx: 500 })).toMatchObject({ maxLength: 1, opacity: 1, fontSizePx: 96 });
  });

  it("defaults the internal service off and validates HTML layer paths", () => {
    expect(normalizeBarrageConfig({})).toMatchObject({ internalServiceEnabled: false, bilibiliEnabled: false, bilibiliRoomId: "", layerMode: "NATIVE", htmlLayerPath: "" });
    expect(normalizeBarrageConfig({ layerMode: "HTML", htmlLayerPath: "widgets\\barrage.html" })).toMatchObject({ layerMode: "HTML", htmlLayerPath: "widgets/barrage.html" });
    expect(normalizeBarrageConfig({ layerMode: "HTML", htmlLayerPath: "../outside.html" }).htmlLayerPath).toBe("");
  });

  it("accepts a Bilibili room id or live URL and rejects unrelated input", () => {
    expect(normalizeBilibiliRoomId("0012345")).toBe("12345");
    expect(normalizeBilibiliRoomId("https://live.bilibili.com/21449083?live_from=86002")).toBe("21449083");
    expect(normalizeBilibiliRoomId("https://example.com/21449083")).toBe("");
  });
});
