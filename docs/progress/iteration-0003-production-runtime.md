# Iteration 0003: Persistent Project and Runtime Outputs

Status: implemented foundation, 2026-08-07

This iteration moves the desktop slice beyond in-memory prototype state:

- `.showos` directories now contain an atomic `manifest.json`, `show.db`,
  `resources/`, runtime exports, and backups directories.
- `@showos/project-store` uses Node's local SQLite engine with an ordered schema
  migration and validates all resource paths below the project directory.
- Program edits and Runtime snapshots/events are persisted by the Electron main
  process. Runtime events are committed before snapshots are broadcast.
- External resource import copies files into the project and records kind,
  relative path, SHA-256, size, and validation status.
- Opening the Runtime window also creates independent borderless main-stage and
  secondary-stage output windows. Renderers have no Node access; local HTML
  widgets use a sandboxed iframe.
- The desktop starts a read-only local terminal service with a process-scoped
  join code, snapshot HTTP endpoint, Server-Sent Events stream, and a minimal
  WebSocket snapshot channel.

Still required before formal venue release: display-device selection and
recovery UI, complete editable Show/Role/Instruction persistence, conservative
media preflight/codec validation, richer role-filtered terminal configuration,
packaging/signing/automatic update, and Windows hardware smoke tests with
actual media files.
