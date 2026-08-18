# Iteration 0008: Runtime Estimates and HTML Widgets

Status: completed, 2026-08-08

## Objective

Make live timing actionable when a Program has no fixed duration, clarify the
Runtime close lifecycle, expose output fullscreen controls, and provide usable
offline HTML-widget starting points.

## Behavior

- New Programs default to a five-minute expected duration.
- Existing Programs with `expectedDurationMs: null` remain open-duration
  Programs. Runtime and staff terminals use five minutes only as a displayed
  estimate and label it as estimated; the project record is not rewritten.
- Runtime and staff terminals show elapsed time, remaining or overtime, and a
  progress indicator from the same authoritative Runtime clock.
- Closing Runtime asks whether to end the active Program and close, hide the
  control window while continuing in the background, or cancel.
- Output windows toggle borderless fullscreen with `F11` and leave fullscreen
  with `Esc`.
- The lottery and quiz templates are single-file, offline, sandbox-compatible
  HTML widgets under `docs/templates/html-widgets`.

## Validation

- `corepack pnpm test`: all workspace tests passed (domain 7, project-store 6,
  desktop terminal server 5).
- `corepack pnpm build`: domain, project-store, and Electron renderer builds
  passed.
- Browser acceptance covered the Runtime READY state, start, pause, resume,
  estimated timing, and output status. Output windows expose `F11`/`Esc`
  fullscreen controls.

## Persistence

No schema migration is required. The nullable duration field keeps its
existing meaning, while the five-minute fallback is presentation-only for old
open-duration Programs. Only newly created Programs persist five minutes by
default.
