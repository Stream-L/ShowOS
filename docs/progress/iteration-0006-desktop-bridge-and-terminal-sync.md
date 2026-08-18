# Iteration 0006: Desktop Bridge and Role Terminal Synchronization

Status: completed, 2026-08-07

## Objective

Close the production gaps found during the Electron acceptance of the B1-B7
flow. The production renderer must use the Electron project store and Runtime
authority; a missing preload bridge must be visible rather than silently
falling back to browser fixture state.

## Business Flow Coverage

| Issue | Production behavior |
| --- | --- |
| B1/B3 | Open and import dialogs are owned by the editor window; resource imports are copied into the active Show resources directory. |
| B7 | Closing the Runtime control restores the editor and closes only its two output windows. |
| Terminal Sync | A join code discovers current Roles, entry requires selecting an existing Role, and an empty Role set blocks entry. |
| Terminal Sync | Terminal payloads contain only the selected Role's applicable instructions and are broadcast from the authoritative Runtime snapshot. |

## Acceptance Evidence

- Electron production page exposes `window.showOS` after the preload change.
- Runtime opens as three independent renderer targets (control, main output,
  secondary output); closing control leaves the editor target.
- Terminal integration tests cover no-role blocking, valid Role selection,
  Role-filtered instructions, Runtime broadcast, deleted-Role invalidation,
  and invalid join codes.
- In-app terminal acceptance verified Role selection, READY -> PLAYING state
  synchronization, clock continuity after refresh, and blocking after Role
  deletion.
- Full strict TypeScript, 17 workspace tests, Electron production build, and
  built main/preload syntax checks pass.

## Remaining Limits

- Native file and directory dialogs still require a real Electron desktop
  session for manual selection; the browser cannot operate those OS dialogs.
- Output-device routing and full Runtime lifecycle history remain outside this
  repair iteration.
