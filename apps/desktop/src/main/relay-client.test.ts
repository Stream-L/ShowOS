import { createServer } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { createRelayMessage, encodeSseEvent } from "@showos/protocol";
import { readRelayClientConfig, RelayClient } from "./relay-client.js";

describe("RelayClient", () => {
  let closeServer: (() => void) | null = null;
  afterEach(() => closeServer?.());

  it("reads complete environment configuration and enforces HTTPS remotely", () => {
    expect(readRelayClientConfig([], {})).toBeNull();
    expect(readRelayClientConfig([], { SHOWOS_RELAY_URL: "http://127.0.0.1:17850", SHOWOS_RELAY_CHANNEL: "show", SHOWOS_RELAY_SUBSCRIBE_TOKEN: "subscribe-token-1234" })).toMatchObject({ channelId: "show" });
    expect(() => readRelayClientConfig([], { SHOWOS_RELAY_URL: "http://relay.example.com", SHOWOS_RELAY_CHANNEL: "show", SHOWOS_RELAY_SUBSCRIBE_TOKEN: "subscribe-token-1234" })).toThrow(/HTTPS/);
  });

  it("receives versioned SSE messages", async () => {
    const message = createRelayMessage("show", { text: "from relay", source: "QQ" }, "2026-08-09T00:00:00.000Z", "message-1");
    const server = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(encodeSseEvent({ protocolVersion: 1, type: "message", message }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    closeServer = () => server.close();
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const received = new Promise<string>((resolve) => {
      const client = new RelayClient({ baseUrl: `http://127.0.0.1:${port}`, channelId: "show", subscribeToken: "subscribe-token-1234" }, (value) => { client.stop(); resolve(value.text); });
      client.start();
    });
    await expect(received).resolves.toBe("from relay");
  });
});
