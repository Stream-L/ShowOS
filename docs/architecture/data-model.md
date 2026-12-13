# Data Model

Status: baseline model, 2026-08-06

## Design Rules

1. Stable IDs are UUIDs and never depend on list order or filenames.
2. Program order is explicit and transactionally updated.
3. Resources are discovered under the project directory, indexed as independent
   records, and referenced by output assignments.
4. A Runtime captures one immutable Show configuration revision.
5. Current state is a projection; Runtime events are the audit trail.
6. Times are stored as UTC ISO-8601 timestamps; durations are integer
   milliseconds.
7. Persisted and network data is validated against versioned schemas.

## Project Layout

```text
Example.show/
|-- manifest.json
|-- show.db
|-- resources/
|   |-- video/
|   |-- audio/
|   |-- image/
|   `-- html/
|-- runtime/
|   `-- exports/
`-- backups/
```

`manifest.json` contains only identity and compatibility metadata needed before
opening the database:

```json
{
  "format": "showos-project",
  "formatVersion": 1,
  "projectId": "01989d75-0000-7000-8000-000000000001",
  "name": "Example Show",
  "createdAt": "2026-08-06T10:00:00.000Z",
  "updatedAt": "2026-08-06T10:00:00.000Z"
}
```

The manifest is written atomically. `show.db` uses SQLite transactions and
foreign keys. A project is cleanly checkpointed before backup or migration.

## Configuration Entities

### Show

New Shows use the `.show` directory suffix. The editor also opens existing `.showos` directories.

| Field | Meaning |
| --- | --- |
| `id` | Project identity |
| `name` | Display name |
| `description` | Optional operator notes |
| `status` | `DRAFT`, `READY`, or `ARCHIVED` |
| `configuration_revision` | Increments after each committed edit |
| `created_at`, `updated_at` | Audit timestamps |

### Program

| Field | Meaning |
| --- | --- |
| `id`, `show_id` | Identity and owner |
| `name` | Operator-facing title |
| `category` | User-facing classification such as song, dance, host, or interaction |
| `run_mode` | `MANUAL` or `MEDIA_DRIVEN` |
| `start_policy` | `MANUAL` or `AUTO_ON_READY` |
| `position` | Linear order key |
| `duration_mode` | `RESOURCE`, `ESTIMATED`, or `OPEN` |
| `expected_duration_ms` | Nullable planned duration |
| `operator_notes` | Editing/runtime notes |

### Resource

Opening a Show scans its `resources/` directory. Supported unindexed files are
offered for registration; missing indexed files become invalid. Import copies an
external file into a kind-specific project subdirectory and then registers it.
The database never treats an external absolute path as a formal-run resource.

| Field | Meaning |
| --- | --- |
| `id`, `show_id` | Identity and owner |
| `kind` | `VIDEO`, `AUDIO`, `IMAGE`, `TEXT`, or `HTML_WIDGET` |
| `display_name` | Human-readable name |
| `relative_path` | Path constrained under project `resources/` |
| `sha256`, `size_bytes` | Integrity and duplicate detection |
| `media_metadata_json` | Validated codec, dimensions, channels, duration |
| `validation_status` | `PENDING`, `VALID`, `WARNING`, or `INVALID` |

### Output Assignment

Associates one Program with a target and content. Targets initially include
`MAIN_STAGE`, `SECONDARY_STAGE`, and `AUDIO`. `MAIN_STAGE` and
`SECONDARY_STAGE` share the same resource capabilities: video, image, text,
audio composition, and sandboxed local HTML widgets. `SECONDARY_STAGE` remains
audience-visible and is not a staff instruction or teleprompter target. An
assignment references a Resource or inline structured content and stores
target-specific presentation options as versioned JSON. Stage assignments also
store `preStartBehavior` and `postEndBehavior`. Both default to `BLACK` and
can explicitly show an `IMAGE` (`preStartImagePath` or `postEndImagePath`)
or the Show-wide `SHOW_COVER` (`coverImagePath`). Paths are relative to
the Show's resources directory. Linked secondary output follows explicit image
choices. Independent secondary output uses its own program settings. The
Show cover path and the program choices are captured in the Runtime snapshot.

An `HTML_WIDGET` is a project-local directory containing `widget.json`, an
entry HTML file, and local assets. Its manifest declares a schema version,
entrypoint, and optional requested capabilities. MVP grants no privileged
capability, external navigation, or network access; unsupported requests fail
preflight rather than being silently granted.

### Role and Instruction

A Role is Show-specific, such as host, performer, lighting, or sound. It stores
a display name, description, and versioned terminal-view preferences controlling
whether current Program timing, next Program, role instructions, and output
previews are visible. Connected terminals are session records rather than part
of the editable Role itself. An
Instruction associates a Program and Role with `trigger_phase`, `priority`, a
short terminal summary, and optional detailed content. Initial trigger phases
are `PREVIOUS_PROGRAM_ACTIVE`, `PROGRAM_READY`, and `PROGRAM_ACTIVE`. MVP timing
is Program-level only; it is not a cue timeline.

### Barrage Configuration and Control Event

Each Show stores one `barrageConfig` JSON value in `project_meta`. It contains
the local-service switch, Bilibili source switch and room ID, NapCat source
switch and QQ group ID, audience output target (`MAIN`, `SECONDARY`, or `BOTH`),
maximum message length, blocked-word switch and dictionary, sender cooldown,
anonymous-sender policy, and live rendering parameters (font size, opacity, and
travel speed). The desktop keeps provider credentials and relay tokens outside
the Show project.

Show-specific barrage control actions are append-only records in
`barrage_control_events`. Each record stores the Runtime identity, barrage
revision, operator action (`SHOW`, `HIDE`, `CLEAR`, or `UPDATE_VISUALS`), and
UTC timestamp. The desktop persists the record before broadcasting the resulting
snapshot to renderer and output windows.

## Runtime Entities

### Runtime

| Field | Meaning |
| --- | --- |
| `id`, `show_id` | Execution identity and source Show |
| `mode` | `REHEARSAL` or `FORMAL` |
| `configuration_revision` | Frozen revision used for this run |
| `status` | `CREATED`, `ACTIVE`, `COMPLETED`, or `ABORTED` |
| `current_program_id` | Nullable current Program |
| `program_status` | `IDLE`, `READY`, `PLAYING`, `PAUSED`, or `ENDED` |
| `revision` | Monotonic synchronized state revision |
| `started_at`, `ended_at` | Actual run timestamps |

Runtime-dependent Program, assignment, role, and instruction data is copied to
snapshot tables at Runtime creation. This preserves the executed plan even if
the editable Show changes later.

### Runtime Event

Every accepted command creates one append-only event with:

- event ID and Runtime revision;
- event type and UTC timestamp;
- actor (`OPERATOR` or `SYSTEM`);
- affected Program ID;
- validated JSON payload;
- optional operator note.

Initial event types are `RUNTIME_STARTED`, `PROGRAM_PREPARED`, `PROGRAM_STARTED`,
`PROGRAM_PAUSED`, `PROGRAM_RESUMED`, `PROGRAM_ENDED`, `PROGRAM_JUMPED`,
`MEDIA_ERROR`, `OPERATOR_NOTE`, `RUNTIME_COMPLETED`, and `RUNTIME_ABORTED`.

## Invariants

- A Show has at most one active Runtime on one desktop instance.
- Formal Runtime creation requires a successful preflight for the exact
  configuration revision.
- The current Program must exist in the Runtime snapshot.
- Runtime revision increases exactly once per accepted state-changing command.
- Runtime events are never updated or deleted through normal application flows.
- Deleting a referenced Resource is rejected until assignments are removed.
- Relative paths cannot escape the project root.
- `MEDIA_DRIVEN` Programs require one valid primary media assignment and use its
  playback clock. Media completion never advances to the next Program without
  an operator command.
- Entering `READY` must not emit visible media frames or audio before the output
  pre-start behavior and Program start policy have been applied atomically.

## Migration Policy

Both manifest format and database schema have independent integer versions. The
current database schema is version 16. Version 5 added `barrageConfig`, version 6
added `barrage_control_events`, version 7 added `terminalAccessConfig`, and
version 8 added Bilibili settings. Version 9 defaults the NapCat source to off
and the blocked-word switch to on. Version 10 seeds empty dictionaries from the application default once and preserves existing custom dictionaries. The stored value contains the imported words, allowing the Show to move between computers. Version 11 clamps configured program estimates to 1–9999 seconds and preserves historical Runtime snapshots. Version 12 adds optional pause-screen and media-position fields to live snapshots. Older Runtime snapshots use the default freeze behavior and zero media offset. Version 13 adds Show-level secondary-stage settings under `project_meta`. The default is linked to the Program. Version 14 introduces a separate program list and configuration revision in those settings. It migrates the saved secondary resource to the first program and carries over a different last-selected resource as a second program. Independent secondary Runtime snapshots and events use their own stream in the existing runtime tables. Version 15 stores the Show cover in `project_meta` and migrates legacy `POSTER` settings to a specified image. A legacy program's bound stage asset is reused if its path is an image. Historical snapshots are preserved. Version 16 supports an optional program timeline with one visual track and one audio track. Each clip stores an ID, project-relative path, start, source in-point, and duration. The final image may have open duration. Legacy single-resource programs keep their existing projection until timeline editing is enabled. Operator seeks and jumps are saved in the Runtime stream. High-frequency media observations are transient.
Opening an older supported version first creates a backup, then applies ordered
transactional migrations. Opening a newer unknown version is read-only and
requires a newer ShowOS release; it must never be downgraded implicitly.
