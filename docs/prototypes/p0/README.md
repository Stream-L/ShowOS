# ShowOS P0 Prototype

This dependency-free prototype validates the first desktop and role-terminal
workflows before production UI development.

Open `index.html` directly in a browser. `runtime.html` is the separate live
control window opened by the project prototype. The prototype supports:

- switching among project, Program, resource, role, preflight, Runtime, and
  terminal views;
- selecting and editing representative Programs;
- separating user-facing Program category from manual/media-driven run mode;
- opening a Show by directory path, rescanning its project resources, and
  selecting files for import;
- assigning a sandboxed local HTML widget to the audience-visible secondary
  stage while keeping private staff instructions separate;
- adding an unconfigured Program;
- opening a dedicated control window and starting, pausing, resuming, ending,
  and advancing a simulated Runtime;
- opening the second-level editor for a role instruction;
- opening a role card to edit terminal visibility and review its instructions;
- configuring black/hold/poster preparation, manual/automatic start, and
  post-end output behavior;
- a dedicated terminal preview, plus automatic terminal layout below 700 px.
- a terminal-access view with separately copyable staff-terminal and barrage
  addresses/codes, Program numbers, and an estimated Program start lookup.

All data resets when the page reloads. No Show project, media file, network
service, or production component is used.
