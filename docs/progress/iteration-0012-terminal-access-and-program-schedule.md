# Iteration 0012: Terminal Access And Program Schedule

Status: implemented; automated test rerun pending  
Date: 2026-08-10

## Objective

Reduce setup errors at the venue and make Program order useful to performers.
The editor exposes the staff-terminal and audience-barrage connection details
in one place, while every operational Program label includes its stable
one-based position in the active configuration or Runtime snapshot.

## Product Rules

- Staff-terminal and barrage addresses and join codes remain separate. Each
  value has its own copy command so operators do not need to select text.
- A server bound to all interfaces advertises a LAN IPv4 address rather than
  `127.0.0.1`; loopback remains valid for local-only test servers.
- Program numbers are presentation positions, not identities. Persistent
  references continue to use Program IDs.
- Staff terminals provide a Program dropdown. The projected start of a future
  Program equals the current Program's estimated remaining time plus the
  estimated durations of intervening Programs.
- A projection is always labeled as estimated. While READY, PAUSED, or ENDED,
  the terminal states the assumption (for example, "if the show continues
  now") because operator delay cannot be predicted.
- Past Programs display as completed and the current Program displays its
  current state rather than a fabricated start time.

## Acceptance

1. The editor can independently copy both URLs and both join codes.
2. Program numbers appear in the editor, Runtime current/next views, staff
   terminal current/next views, and instruction source labels.
3. A staff terminal can select any Program and see completed/current/estimated
   status without gaining Runtime control.
4. Estimate calculations use the authoritative Runtime clock and the existing
   five-minute fallback for open-duration Programs.
5. Terminal reconnects refresh the Program list and projection automatically.

## Verification

- Workspace strict TypeScript checks passed.
- Electron main, preload, and renderer production build passed.
- P0 `app.js` and `runtime.js` syntax checks passed.
- Browser acceptance passed at 1440x900, 1280x800, and 390x844 with no
  horizontal overflow or console errors. The mobile Program lookup remained
  visible without overlap.
- The desktop Vitest command could not be rerun because the execution approval
  service disconnected before starting it. This is recorded as pending rather
  than passed.
