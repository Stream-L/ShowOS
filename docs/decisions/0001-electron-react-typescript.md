# ADR 0001: Electron, React, and TypeScript

Status: accepted, 2026-08-06

## Decision

Build the Windows control application with Electron. Use React and strict
TypeScript for control, output, and terminal renderers. Use a pnpm monorepo for
applications and shared packages.

## Rationale

ShowOS needs mature multi-window and multi-display control, predictable Chromium
media behavior, a local HTTP/WebSocket service, and direct Windows integration.
Electron provides these capabilities in one well-understood runtime and keeps
the first implementation in a single language.

The distribution is larger than a WebView-based application, but installation
size is less important than display and media reliability for the target use.

## Consequences

- Node APIs stay in the main process behind narrow preload bridges.
- Electron and Chromium versions are upgraded deliberately and media-regression
  tested before release.
- Output windows and untrusted local HTML-widget content use separate security
  boundaries.
