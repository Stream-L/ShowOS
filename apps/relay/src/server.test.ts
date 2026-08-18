import { afterEach, describe, expect, it } from "vitest";
import { normalizeChannelConfig, type RelayConfig } from "./config.js";
import { RelayServer } from "./server.js";

const channel = normalizeChannelConfig({
  id: "campus-show",
  name: "Campus Show",
  audienceCode: "audience-code-1234",
  publishToken: "publish-token-1234",
  subscribeToken: "subscribe-token-1234",
  maxLength: 40,
  cooldownMs: 0
});

const config: RelayConfig = { host: "127.0.0.1", port: 17850, publicBaseUrl: null, trustProxy: false, channels: [channel] };

describe("RelayServer", () => {
  let server: RelayServer | null = null;
  afterEach(() => server?.close());

  it("publishes authenticated adapter messages to a desktop SSE subscriber", async () => {
    server = new RelayServer(config);
    const info = await server.listen(0);
    const controller = new AbortController();
    const eventsResponse = await fetch(`${info.url}/v1/channels/${channel.id}/events`, { headers: { authorization: `Bearer ${channel.subscribeToken}` }, signal: controller.signal });
    expect(eventsResponse.status).toBe(200);
    const reader = eventsResponse.body!.getReader();
    await reader.read();

    const publish = await fetch(`${info.url}/v1/channels/${channel.id}/ingest`, {
      method: "POST",
      headers: { authorization: `Bearer ${channel.publishToken}`, "content-type": "application/json" },
      body: JSON.stringify({ text: "  remote  message ", displayName: "Bot", source: "QQ", sourceMessageId: "qq-1" })
    });
    expect(await publish.json()).toMatchObject({ accepted: true, duplicate: false, deliveredSubscribers: 1 });
    const event = new TextDecoder().decode((await reader.read()).value);
    expect(event).toContain('"source":"QQ"');
    expect(event).toContain('"text":"remote message"');
    controller.abort();
  });

  it("serves the audience page and protects channel APIs", async () => {
    server = new RelayServer(config);
    const info = await server.listen(0);
    const page = await fetch(`${info.url}/c/${channel.id}?code=${channel.audienceCode}`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Campus Show");
    expect((await fetch(`${info.url}/v1/channels/${channel.id}/events`)).status).toBe(401);
    expect((await fetch(`${info.url}/v1/channels/${channel.id}/messages?code=wrong`, { method: "POST", body: "{}" })).status).toBe(401);
  });

  it("deduplicates provider messages by source id", async () => {
    server = new RelayServer(config);
    const info = await server.listen(0);
    const publish = (): Promise<Response> => fetch(`${info.url}/v1/channels/${channel.id}/ingest`, {
      method: "POST",
      headers: { authorization: `Bearer ${channel.publishToken}`, "content-type": "application/json" },
      body: JSON.stringify({ text: "message", source: "QQ", sourceMessageId: "same-id" })
    });
    expect(await (await publish()).json()).toMatchObject({ duplicate: false });
    expect(await (await publish()).json()).toMatchObject({ duplicate: true });
  });
});
