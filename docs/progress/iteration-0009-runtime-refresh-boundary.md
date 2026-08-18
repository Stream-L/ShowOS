# Iteration 0009: Runtime Refresh Boundary

Status: completed, 2026-08-08

## Objective

Allow the current Program to restart without closing Runtime or editing the
Show, identify the source Program of every staff instruction, and replace
window-close-dependent configuration refresh with an explicit Runtime safety
boundary.

## Behavior

- An ended Program can be prepared again in the same Runtime without closing
  the control window or changing Program configuration. The desktop authority
  records and broadcasts the transition to every connected output and staff
  terminal.
- Staff instructions include the source Program number and name. A
  `PREVIOUS_PROGRAM_ACTIVE` instruction is labeled as coming from the next
  Program even though it is displayed while the current Program is active.
- Saving Program order, metadata, or output assignments does not mutate the
  active Runtime snapshot. Runtime displays both configuration revisions when
  an update is pending. Role access changes remain immediately enforceable by
  the terminal service.
- The operator can explicitly load the latest Show configuration only while
  the current Program is `READY` or `ENDED`. Loading creates a new immutable
  Runtime snapshot and broadcasts it to outputs and staff terminals.
- Closing or reopening the Runtime window does not load configuration by
  itself. Window lifecycle and configuration lifecycle are independent.

## Persistence

No persisted Show fields changed, so no schema migration is required. A
configuration load creates a new Runtime record using the existing Runtime
snapshot and event persistence model.

## Validation

- `corepack pnpm test`: 20 tests passed (domain 8, project-store 6, desktop 6).
- `corepack pnpm typecheck`: strict TypeScript checks passed.
- `corepack pnpm build`: the Electron main, preload, and renderer bundles built
  successfully.
- Browser acceptance confirmed `ENDED -> READY` through “重新准备本节目”, with
  the clock reset, main-stage output black, and the Runtime revision advanced.
