# Iteration 0013: Media Duration, Terminal Access, and Widgets

## Scope

This iteration tightens five existing P0 workflows without changing the
Show -> Program -> Runtime -> Terminal architecture.

## Decisions

1. A `MEDIA_DRIVEN` Program derives `expectedDurationMs` from its main-stage
   video or audio resource. Selecting another main media resource or changing
   the run mode to `MEDIA_DRIVEN` resynchronizes and persists the value. The
   duration field is read-only in this mode. Images, text, and HTML widgets are
   not valid timing sources.
2. Program numbers are part of the title hierarchy. They use approximately the
   title size with a quieter accent color, without a large dot separator.
3. Staff-terminal access configuration belongs to the Show project. Random
   mode creates an in-process code; fixed mode stores a validated six-character
   uppercase alphanumeric code and reuses it whenever that Show is opened.
4. Runtime displays a compact list of currently applicable staff instructions
   in the output monitor. Instructions are shown only when the editable project
   revision equals the active Runtime configuration revision.
5. The lottery widget supports name-list and integer-range modes. The quiz
   widget accepts a user-selected `quiz.xlsx` file with fixed columns and gives
   explicit correct and incorrect feedback. The sandbox remains without Node,
   network, or arbitrary filesystem access, so the operator must choose the
   adjacent workbook after the widget is loaded.

## Acceptance

- Binding a video/audio as the main resource of a media-driven Program updates
  its expected duration and Runtime/terminal estimates.
- Fixed staff join codes survive an application restart and project reopen;
  random mode does not persist a generated code.
- Roles and instructions show the live terminal address, current code, and the
  random/fixed setting.
- Runtime never presents unsynchronized edited instructions as live guidance.
- Widget templates remain self-contained and usable in the sandboxed output.

