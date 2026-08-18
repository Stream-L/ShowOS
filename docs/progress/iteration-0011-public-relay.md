# Iteration 0011: Public Barrage Relay

Status: implemented and verified  
Date: 2026-08-09

## Delivered

- Versioned provider-neutral relay protocol in `packages/protocol`.
- Multi-channel Node relay in `apps/relay` with audience page, audience-code
  posting, adapter bearer-token ingest, desktop bearer-token SSE subscription,
  source-message deduplication, cooldowns, heartbeats, and health checks.
- Optional desktop relay client with HTTPS enforcement for non-localhost URLs,
  reconnect backoff, and no impact on local playback when disconnected.
- Dockerfile and Compose deployment under `deploy/relay`.
- A temporary-credential launcher for connecting ShowOS without writing relay
  tokens into a Show project.

## Verification

- Typecheck passed for all seven active packages.
- 35 tests passed, including relay protocol, authentication, SSE delivery,
  deduplication, desktop reconnection parsing, and local moderation of relay
  messages.
- Electron and relay builds passed.
- Compiled relay passed a real localhost health, audience-page, and adapter
  publish check.
- The final Docker file layout was reproduced in a temporary runtime directory
  and the relay started successfully without the monorepo present.

## Deferred

- QQ, Discord, and channel-specific adapters remain separate processes. They
  should only translate provider events to `/v1/channels/:id/ingest` and must
  keep their provider credentials outside ShowOS.
- Docker itself was unavailable on the development machine, so the image was
  not built locally; the Dockerfile uses standard Node 22 and Compose syntax.
