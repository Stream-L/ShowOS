# ShowOS Agent Guide

## Product Direction

ShowOS is a Windows-first control system for campus and small-stage shows. The
system is organized around Show -> Program -> Runtime -> Terminal Sync. A
Program is the operating unit; media files are resources used by a Program,
not the primary workflow object.

Use display terms precisely:

- main-stage display: the primary audience-visible stage content;
- secondary-stage display: another audience-visible stage renderer with the
  same video, image, text, audio-composition, and sandboxed local HTML-widget
  resource capabilities as the main-stage display;
- staff terminal: a private role-filtered browser view for workers;
- teleprompter: a future performer-facing output, separate from all three.

Never place private role instructions on the secondary-stage display.

Read these documents before changing product behavior:

- `需求文档.md`
- `核心业务流程.md`
- `一些需要注意的原则.md`
- `docs/product/mvp-scope.md`
- `docs/product/glossary.md`
- `docs/architecture/system-architecture.md`
- `docs/architecture/data-model.md`

## Delivery Rules

1. Clarify and document a feature before implementing it.
2. Create or update a prototype before implementing a new user-facing workflow.
3. Keep the desktop app authoritative for Runtime state. Receiving terminals
   must never advance a show.
4. Keep core media playback local. Network loss must not stop the main output.
5. Separate editable Show configuration from immutable Runtime records.
6. Add a schema migration for every persisted-data change. Never silently
   reinterpret an older Show project.
7. Record every Runtime control action as an event before broadcasting the new
   snapshot.
8. Custom HTML content must run sandboxed without Node.js or filesystem access.
9. Do not add live streaming, device automation, timeline editing, cloud sync,
   or collaborative editing to the MVP without an approved scope change.
10. Preserve unrelated user changes and keep generated files out of commits.
11. Open a Show by its project directory path. Discover resources only below
    that project; importing an external file copies it into `resources/`.
    Never persist an external absolute path for formal Runtime playback.
12. Keep project editing and live Runtime control in separate desktop windows.
13. Program category is descriptive metadata. `MANUAL` versus `MEDIA_DRIVEN`
    run mode determines behavior; do not use content categories as state logic.
14. Treat `READY` as a safety boundary. Preload media without visible frames or
    audio, apply output preparation behavior, and default to black plus manual
    start. Automatic start must be an explicit per-Program choice.

## Keep the Development Guide Current

- Read [项目架构与开发指南.md](项目架构与开发指南.md) before deciding where to add
  or change a feature.
- If a change affects module responsibilities, source paths, entry points, IPC
  or network contracts, persisted data, feature extension points, build, or
  release workflows, update the guide in the same change before marking the task
  complete. Check the relevant paths and commands against the implementation.
- Keep the guide focused on how the current source works. Update linked design
  or operational documents when their specific instructions change.

## Repository Boundaries

- `apps/desktop`: Electron application, local service, control UI, and outputs.
- `apps/terminal`: browser UI for role-filtered, read-only show information.
- `packages/domain`: framework-free domain types and transition rules.
- `packages/protocol`: versioned HTTP/WebSocket contracts.
- `packages/project-store`: Show project persistence and migrations.
- `packages/ui`: shared visual primitives only; no domain orchestration.

Dependency direction must remain:

```text
apps -> packages
project-store -> domain
protocol -> domain
ui -> no app package
```

Shared packages must never import from an app.

## Quality Bar

- Use strict TypeScript and validate all disk/network inputs at runtime.
- Prefer deterministic domain functions for Runtime transitions.
- Unit-test transition rules, schema migrations, and protocol serialization.
- Integration-test project recovery and terminal reconnection.
- Verify media and multi-display workflows manually on Windows before release.
- Keep control operations usable without precise pointer movement or hidden
  gestures; live operation must favor clarity over density.
