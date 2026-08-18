import { loadRelayConfig } from "./config.js";
import { RelayServer } from "./server.js";

const config = loadRelayConfig();
const server = new RelayServer(config);
const info = await server.listen();
console.log(`ShowOS relay listening at ${info.url}`);
for (const channel of config.channels) console.log(`Channel ${channel.id}: ${info.url}/c/${encodeURIComponent(channel.id)}?code=${encodeURIComponent(channel.audienceCode)}`);

function shutdown(): void {
  server.close();
  process.exitCode = 0;
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
