# ShowOS Barrage Relay

## Purpose

The relay is an optional public-network bridge for audience messages. It does
not own Runtime state, output state, Show projects, or moderation policy. The
Windows desktop remains the authority that decides whether a message is shown
on stage.

## Flow

```text
audience browser ------ public HTTPS ------> VPS relay
third-party adapter --- authenticated POST -> VPS relay
                                             |
                                             | authenticated SSE
                                             v
                                      ShowOS desktop
                                      local moderation
                                      stage overlay
```

1. Deploy one relay process or container on the VPS.
2. Configure one or more channels. Each channel has an audience code, a
   publish token for adapters, and a subscribe token for ShowOS.
3. Share the channel audience URL. The relay serves a small mobile-friendly
   message page and accepts short text messages.
4. Start ShowOS with the relay URL, channel ID, and subscribe token. ShowOS
   keeps its existing local audience service and merges relay messages into the
   same moderation and display pipeline.
5. A QQ/Discord/other adapter sends normalized messages to the channel publish
   endpoint. Adapters never receive stage control permissions.

## Authority And Failure Rules

- Relay messages are input only; they cannot start, pause, end, or prepare a
  Program.
- The desktop applies its configured blocked words, length, anonymous policy,
  and cooldown before a relay message reaches an output.
- Messages received while barrage is hidden are accepted and discarded locally;
  they are not replayed when the operator shows barrage again.
- Relay outage, VPS outage, or token failure does not stop local media, Runtime,
  or local-LAN audience messages.
- The relay keeps only a bounded in-memory live buffer. It is not a message
  archive and does not persist audience content by default.
- All relay traffic must be behind HTTPS in production. Tokens are supplied via
  VPS environment/secret storage and desktop process configuration, never in a
  `.showos` project.

## Endpoints

- `GET /healthz`: unauthenticated liveness response.
- `GET /v1/channels/:id`: audience channel metadata, requiring the audience
  code query parameter.
- `POST /v1/channels/:id/messages`: audience message endpoint, requiring the
  audience code query parameter.
- `POST /v1/channels/:id/ingest`: adapter endpoint, requiring the publish token
  bearer header.
- `GET /v1/channels/:id/events`: ShowOS SSE subscription, requiring the
  subscribe token bearer header.

The relay uses protocol version 1. The payload is intentionally provider-neutral
so future adapters only translate their source event into the same message
shape.

## Deployment Boundary

The relay is built from `apps/relay` as a separate Node/Docker artifact. A VPS
deployment may host several relay containers or channels alongside other user
projects. The Windows installer contains no VPS credentials and the relay image
contains no Electron code or Show media.
