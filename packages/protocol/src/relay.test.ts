import { describe, expect, it } from "vitest";
import { createRelayMessage, encodeSseEvent, normalizeRelayMessageInput, parseRelayMessage } from "./relay.js";

describe("relay protocol", () => {
  it("normalizes provider-neutral input and round-trips a message", () => {
    const message = createRelayMessage("campus-show", { text: "  晚会   加油 ", displayName: "观众", source: "QQ", sourceMessageId: "42" }, "2026-08-09T00:00:00.000Z", "message-1");
    expect(message).toMatchObject({ channelId: "campus-show", text: "晚会 加油", source: "QQ", sourceMessageId: "42" });
    expect(parseRelayMessage(message)).toEqual(message);
    expect(encodeSseEvent({ protocolVersion: 1, type: "message", message })).toContain('event: message');
  });

  it("rejects empty, overlong, and unsafe source values", () => {
    expect(normalizeRelayMessageInput({ text: " " })).toMatchObject({ ok: false, reason: "empty" });
    expect(normalizeRelayMessageInput({ text: "abcdef" }, 5)).toMatchObject({ ok: false, reason: "too_long" });
    expect(normalizeRelayMessageInput({ text: "ok", source: "QQ/unsafe" })).toMatchObject({ ok: false, reason: "invalid_source" });
  });
});
