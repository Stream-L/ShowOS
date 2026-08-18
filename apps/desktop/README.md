# @showos/desktop

The Windows desktop application is the only control authority in MVP.

It owns in the current production foundation:

- `.showos` project creation/opening, manifest and SQLite persistence,
  versioned migration, program editing persistence, and resource import/indexing;
- Runtime creation and all state transitions;
- a dedicated Runtime control window separate from project editing;
- safe output preparation with black/manual-start defaults and per-Program
  transition policies;
- clean independent main-stage and audience-secondary display windows with
  sandboxed local HTML rendering and resource URL validation;
- a shared stage-renderer contract for video, image, text, audio composition,
  and sandboxed local HTML widgets on either stage output;
- a local read-only HTTP/SSE terminal service used by role terminals;
- runtime event persistence and crash recovery.

Electron's main process owns operating-system capabilities. Renderer processes
receive narrow, typed APIs through a preload bridge. Node integration stays off
in every renderer.
