# Iteration 0004: Core Business Flow Delivery Plan

This iteration follows `核心业务流程.md` as the implementation and acceptance
source. A stage is complete only when its data survives restart, the next stage
can consume it, and the visible outputs stay consistent with the authoritative
Runtime snapshot.

## Flow Gates

| Gate | Business stage | Required implementation | Acceptance evidence |
| --- | --- | --- | --- |
| B1 | Create/open Show | choose a `.showos` directory, write manifest, migrate DB, scan resources | reopen the same directory and recover the same Show revision |
| B2 | Build Program flow | create, edit, reorder, delete Programs with stable IDs | program order and edits remain after restart |
| B3 | Configure content | scan/import resources and assign independent main/secondary outputs | imported files are copied below `resources/`; missing paths block preflight |
| B4 | Configure roles | persist Roles, terminal visibility policy, and Program Instructions | each role sees only its own instructions in a terminal session |
| B5 | Rehearsal | create a frozen Runtime from a configuration revision | edits after Runtime creation do not mutate its snapshot |
| B6 | Preflight/formal ready | validate every referenced resource, output, and role assignment | formal start is blocked with actionable failures; READY is black/manual by default |
| B7 | Execute Runtime | prepare, start, pause, resume, end, prepare next, recover | event log, main output, secondary output, control window, and terminals agree on every revision |
| B8 | Adjust on site | explicit jump/skip and operator notes | adjustment creates an event and is visible to terminals without advancing from a terminal |
| B9 | Close and review | complete/abort Runtime and export immutable events | reopen project and inspect the complete run record |

## Verification Protocol

1. Start with a temporary `.showos` directory containing one valid video, one
   image, one text file, and one HTML widget.
2. Exercise B1-B4 in the editor, close Electron, reopen the same path, and
   compare the saved revision, order, resource hashes, roles, and instructions.
3. Run preflight, create a rehearsal Runtime, and verify the Runtime snapshot
   keeps the frozen configuration revision after an editor change.
4. With main and secondary windows visible, execute every Runtime transition and
   capture the snapshot revision, output state, terminal state, and event row.
5. Disconnect a terminal and the network-facing service; the local Runtime and
   outputs must continue. Reconnect and require a full snapshot resync.
6. Repeat the critical path at 1440x900, 1280x800, and 390x844, checking
   clipping, overflow, overlap, and popup bounds.

The current implementation has B1, B3 (storage/import), B5 (Runtime snapshot
and recovery), B7's core transitions, and the local output/terminal transport.
B2's reorder/delete UI, B4, B6, B8, and B9 remain the next production work and
must not be represented as complete in the UI until their persistence and gates
are implemented.
