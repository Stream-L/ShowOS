# ShowOS Barrage System

## Scope

The first delivery is local-network only. Audience devices open a page served
by the ShowOS desktop, submit short text messages, and receive an explicit
accepted or rejected result. The desktop remains authoritative for whether
accepted messages are visible on either stage output.

The initial live state is deliberately binary: barrage is visible or hidden.
Hiding clears the current overlay. Messages submitted while hidden
are accepted but are not replayed when visibility is enabled again.

## Configuration Flow

1. In Show configuration, choose the output target and set maximum length,
   blocked words, sender cooldown, font size, opacity, and travel speed.
2. ShowOS starts a local audience service and presents its URL and join code.
3. During preflight, send a test message and inspect both stage outputs.
4. Runtime starts with barrage hidden. The operator can show, hide, or clear
   barrage and adjust visual parameters without replacing the Program Runtime.

## Runtime Rules

- Barrage controls never advance a Program.
- The desktop records the accepted control change before broadcasting the new
  barrage snapshot.
- Core media playback is independent from the audience service and continues
  when the network is unavailable.
- Audience messages never contain commands and cannot access project files.
- The output overlay is part of the existing output window, not a separate
  transparent desktop window.

## Repository And Deployment

- `apps/desktop`: local audience service, Runtime controls, and output overlay.
- `apps/audience`: reserved reusable audience web application boundary.
- `apps/relay`: public VPS relay and source-adapter host.
- `packages/protocol`: shared local/relay message contracts.
- `.showos` directories: portable show data only; never application binaries,
  VPS secrets, or source code.

The Windows desktop, audience web application, and VPS relay are built and
deployed separately even though their source code lives in one monorepo.

The optional public-network flow, channel secrets, adapter endpoint, SSE
subscription, Docker deployment, and desktop launch configuration are specified
in `docs/product/barrage-relay.md` and `deploy/relay/README.md`. QQ, Discord,
and other providers only need a small adapter that posts the normalized message
shape to the relay; provider credentials stay outside ShowOS.
