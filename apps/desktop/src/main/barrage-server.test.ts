import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_BARRAGE_CONFIG, type BarrageSnapshot } from "@showos/domain";
import { createRelayMessage } from "@showos/protocol";
import { BarrageServer } from "./barrage-server.js";

describe("BarrageServer", () => {
  let server: BarrageServer | null = null;
  afterEach(() => server?.close());

  it("accepts filtered local messages and broadcasts only while visible", async () => {
    const snapshots: BarrageSnapshot[] = [];
    const controls: string[] = [];
    server = new BarrageServer({ ...DEFAULT_BARRAGE_CONFIG, cooldownMs: 0 }, (snapshot) => snapshots.push(snapshot), (event) => controls.push(event.type), () => "runtime-test");
    const info = await server.listen("127.0.0.1", 0);
    const hiddenResponse = await fetch(`${info.url}/api/messages?code=${info.joinCode}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "第一条" }) });
    expect(await hiddenResponse.json()).toMatchObject({ accepted: true, displayed: false });

    server.dispatch({ type: "SHOW" });
    expect(server.getSnapshot().messages).toHaveLength(0);
    const visibleResponse = await fetch(`${info.url}/api/messages?code=${info.joinCode}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "  晚会   加油  ", displayName: "观众" }) });
    expect(await visibleResponse.json()).toMatchObject({ accepted: true, displayed: true });
    expect(server.getSnapshot().messages[0]).toMatchObject({ text: "晚会 加油", displayName: "观众" });
    expect(snapshots.at(-1)?.messages).toHaveLength(1);
    expect(controls).toEqual(["SHOW"]);
  });

  it("records a control action before publishing its snapshot", () => {
    const order: string[] = [];
    server = new BarrageServer(DEFAULT_BARRAGE_CONFIG, () => order.push("published"), (event) => order.push(`recorded:${event.runtimeId}:${event.type}`), () => "runtime-test");
    server.dispatch({ type: "SHOW" });
    expect(order).toEqual(["recorded:runtime-test:SHOW", "published"]);
  });

  it("rejects blocked words and invalid join codes", async () => {
    server = new BarrageServer({ ...DEFAULT_BARRAGE_CONFIG, blockedWords: ["广告"] }, () => undefined);
    const info = await server.listen("127.0.0.1", 0);
    const blocked = await fetch(`${info.url}/api/messages?code=${info.joinCode}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "广告内容" }) });
    expect(blocked.status).toBe(422);
    const unauthorized = await fetch(`${info.url}/api/config?code=WRONG`);
    expect(unauthorized.status).toBe(401);
  });

  it("applies local moderation and hidden-message rules to relay input", () => {
    server = new BarrageServer({ ...DEFAULT_BARRAGE_CONFIG, cooldownMs: 0, blockedWords: ["广告"] }, () => undefined);
    const blocked = createRelayMessage("show", { text: "广告内容", source: "QQ" }, "2026-08-09T00:00:00.000Z", "relay-1");
    expect(server.receiveRelayMessage(blocked)).toMatchObject({ accepted: false, reason: "blocked_word" });
    const hidden = createRelayMessage("show", { text: "晚会加油", source: "QQ" }, "2026-08-09T00:00:01.000Z", "relay-2");
    expect(server.receiveRelayMessage(hidden)).toEqual({ accepted: true, displayed: false });
    server.dispatch({ type: "SHOW" });
    expect(server.getSnapshot().messages).toHaveLength(0);
    const visible = createRelayMessage("show", { text: "现在显示", source: "QQ" }, "2026-08-09T00:00:02.000Z", "relay-3");
    expect(server.receiveRelayMessage(visible)).toEqual({ accepted: true, displayed: true });
    expect(server.getSnapshot().messages[0]).toMatchObject({ source: "RELAY", text: "现在显示" });
  });
});
