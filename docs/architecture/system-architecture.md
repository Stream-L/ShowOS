# System Architecture

Status: baseline architecture, 2026-08-06

## Context

ShowOS runs primarily on one Windows control computer. That computer must
continue the core show when the venue network is unavailable. Other devices are
read-only information terminals connected through the local network.

```text
                         venue LAN
  phones / tablets  <--------------------+
  role terminals        HTTP + WebSocket |
                                           |
+---------------- control computer --------v----------------+
| Electron main process                                      |
|                                                            |
|  Project Store -> Runtime Engine -> Event Log              |
|                        |             |                      |
|                        +-> Sync Hub -+                      |
|                        |                                    |
|                        +-> Output Coordinator               |
|                              |              |               |
|                        main display   audience side display |
+------------------------------------------------------------+
```

## Applications

### Desktop

`apps/desktop` is one Electron application with separated responsibilities:

- the main process owns windows, displays, local files, the database, local
  networking, and lifecycle recovery;
- the project renderer provides Show editing and opens a separate dedicated
  control window for live operation;
- the Runtime control renderer contains live-only controls and remains usable
  independently of the editing window;
- output renderers provide borderless, clean media surfaces;
- preload bridges expose explicit typed commands instead of Node.js APIs.

The desktop is the only writer for Show data and Runtime state in MVP.

### Terminal

`apps/terminal` is a responsive React web application. The desktop serves its
static files and read-only API. A terminal is replaceable: it stores no
authoritative state and can rebuild its view from a Runtime snapshot.

## Runtime Flow

1. The operator opens a Show and starts preflight validation.
2. Starting a rehearsal or formal run creates a Runtime from a configuration
   revision. Later editing cannot mutate that Runtime's snapshot.
3. A control command is validated against the current Runtime state.
4. The resulting event and state update commit in one local transaction.
5. The desktop updates output windows and broadcasts the new versioned snapshot.
6. Terminals discard stale versions. A version gap triggers a full resync.

The initial transition set is intentionally small:

```text
IDLE -> READY -> PLAYING -> ENDED
                   |  ^
                   v  |
                 PAUSED
```

Jump and manual end are explicit operator commands that generate events. Invalid
transitions fail without partially updating an output or terminal.

`READY` is a real safety boundary, not an alias for playback. Entering it loads
media hidden, seeks to the start, keeps audio silent, and applies each output's
pre-start behavior. The default main-stage behavior is black. With the default
`MANUAL` start policy, only a later operator command removes black and begins
playback. `AUTO_ON_READY` is opt-in per Program. Media completion never advances
to the next Program without an operator command.

## Local Network Protocol

- HTTP provides terminal assets, health, role discovery, and full snapshots.
- WebSocket pushes ordered Runtime updates and connection health messages.
- Each envelope includes `protocolVersion`, `runtimeId`, `revision`, `type`, and
  `sentAt`.
- The local server binds to the selected LAN interface only after the operator
  enables terminal access.
- MVP uses a random session join code and a short-lived terminal token. Runtime
  control endpoints are not exposed to terminal clients.

## Media and Outputs

ShowOS opens a Show by selecting its `.showos` project directory. The project
store scans supported files under `resources/` and reconciles them with the
resource index. Importing an external file copies it into that directory before
it can be assigned to a Program. Formal Runtime resources never depend on an
external absolute path or remote URL. A Program points to resource IDs and
output assignments;
the output coordinator resolves those references and records load/playback
failures as Runtime events. Main and secondary stage displays share one renderer
contract and can independently load video, image, text, audio-composition, and
sandboxed local HTML-widget resources. The secondary display is
audience-visible and commonly carries Program announcements, performer/guest
information, dynamic visuals, and interaction QR codes, but is not restricted
to those uses. Role instructions remain private to staff terminals. A future
performer teleprompter is a separate output type and security boundary.

MVP officially validates a conservative media profile before formal runs:

- video: MP4 with H.264 video and AAC audio;
- audio: MP3, WAV, or AAC/M4A;
- image: PNG, JPEG, or WebP.

Other Chromium-supported files may preview, but they are not marked ready for a
formal run until the compatibility policy is expanded.

## Failure Model

- Network loss: local output and control continue; terminals show stale/offline
  state and resync when connectivity returns.
- Terminal failure: no effect on Runtime or output.
- Output renderer failure: desktop recreates the window and records an error.
- Desktop restart: the operator is offered recovery from the last committed
  Runtime snapshot; playback does not resume automatically.
- Missing/corrupt resource: preflight blocks formal Runtime unless the operator
  explicitly returns to editing and fixes it.

## Security Boundaries

- Electron renderers use sandboxing, context isolation, and no Node integration.
- Preload APIs are allow-listed and schema-validated.
- Terminal APIs are read-only and role-filtered.
- File paths from manifests or network messages are never trusted directly.
- Local HTML widgets run in isolated sessions with no Node, arbitrary
  filesystem access, desktop preload, unrestricted navigation, or default
  internet access. Any future host messaging uses an allow-listed, versioned
  capability API.
