# ShowOS MVP Scope

Status: approved baseline, 2026-08-06

## Outcome

The MVP must complete one reliable loop: build a Show, rehearse it, run it from
one control computer, present local media, synchronize read-only terminals, and
retain an auditable execution record.

## Included

1. Create, open by directory path, inspect, back up, and migrate a Show project.
2. Scan supported files under the Show `resources/` directory and reconcile
   them with the resource index.
3. Build and reorder a linear Program list.
4. Set Program category, run mode, expected duration, notes, and output
   assignments, plus pre-start display, start policy, and post-end display.
5. Import external video, audio, and image files by copying them into the
   independent project resource pool.
6. Validate missing files, duplicate resources, supported media, and output
   assignments before a Runtime starts.
7. Configure Show-specific roles and Program-level instructions, including
   trigger phase, priority, short terminal prompt, and detailed content.
   Role settings include terminal visibility preferences, connected-terminal
   status, and a cross-Program instruction summary.
8. Create rehearsal and formal Runtime sessions from a configuration snapshot.
9. Open live control in a dedicated desktop window and prepare, start, pause,
   resume, end, and jump to a Program.
10. Present a clean local main-stage output and an audience-visible secondary
   stage output. Both support independent video, image, text, audio-composition,
   and sandboxed local HTML-widget resources.
11. Serve a role-filtered terminal on the local network.
12. Reconnect terminals using a full state snapshot plus ordered updates.
13. Record control actions, Program timing, operator notes, and media failures.
14. Recover the most recent active Runtime after an unexpected desktop exit.

## Not Included

- Multi-track or cue timeline editing;
- lighting, sound-console, MIDI, OSC, or DMX automation;
- live streaming and multi-camera switching;
- cloud accounts, cloud sync, or remote internet control;
- simultaneous collaborative Show editing;
- bullet comments, audience interaction, or moderation;
- advanced subtitles and lyric timing;
- dedicated performer teleprompter output;
- privileged HTML widgets with Node, unrestricted filesystem, arbitrary
  navigation, default internet access, or unversioned desktop messaging.

MVP HTML widgets are local display resources running in a restricted sandbox.
They may render static or self-contained dynamic content on either stage output,
but receive no privileged host capability by default.

## MVP Acceptance Scenario

A control operator can copy a complete project to an offline Windows computer,
open it, pass preflight checks, connect a main display, run at least ten mixed
Programs, pause or jump when the stage changes, keep browser terminals aligned,
finish the Show, and inspect the exact event history afterward.
