# Iteration 0007: Output Window and Resource Access Repair

Status: completed, 2026-08-07

## Objective

Make the three desktop surfaces explicit and usable: the project editor, the
independent Runtime control window, and the two independent audience output
windows. Prevent output windows from covering the control surface on a
single-display workstation.

## Behavior

- Opening Runtime creates only the independent control window.
- Runtime provides separate commands for the main-stage display and the
  secondary-stage display.
- On one display, each output opens as a normal framed preview window. With
  multiple displays, an output opens frameless on its preferred display.
- The resource page keeps native external-file import and adds a command to
  open the active Show's `resources/` directory for direct file placement and
  rescanning.

## Acceptance

1. Editor and Runtime remain separate windows.
2. Runtime opening does not create or cover itself with an output window.
3. Main-stage and secondary-stage commands create different renderer windows.
4. Closing Runtime closes its output windows and restores the editor.
5. Imported or directly copied resources remain below the active Show project.

## Validation

- Electron target inspection confirmed editor-only startup, editor plus Runtime
  after opening control, and four distinct targets after explicitly opening
  the main-stage and secondary-stage displays.
- Closing Runtime removed both output targets and left the editor running.
- Strict TypeScript, 17 workspace tests, Electron production build, and built
  main/preload syntax checks pass.
