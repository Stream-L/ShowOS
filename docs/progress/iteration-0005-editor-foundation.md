# Iteration 0005: Production Editor Foundation

Status: completed, 2026-08-07

## Objective

Complete the editable Show workflow in `apps/desktop` using real project data.
The files under `docs/prototypes/p0` are visual references only and are not a
data source, fallback state, or implementation dependency.

## Business Flow Coverage

| Stage | Production behavior in this iteration |
| --- | --- |
| B1 | Open a `.showos` project directory and replace the active desktop project |
| B2 | Add, edit, delete, move up, and move down Programs with SQLite persistence |
| B3 | Scan and import project Resources, then bind them independently to main-stage and secondary-stage outputs |
| B4 | Create, edit, and delete Roles and Program Instructions with SQLite persistence |
| B5-B6 | Derive the editor overview and preflight result from the active project instead of fixed fixture values |

## Button Audit

Every visible editor command must either complete a real operation or be
disabled with a visible reason. The following commands currently require a
production implementation:

- open another Show;
- add, delete, move up, and move down a Program;
- edit Program identity, run behavior, and expected duration;
- scan and import Resources;
- assign or clear main-stage and secondary-stage Resources;
- create, save, and delete Roles;
- create, save, and delete Program Instructions;
- show the live staff-terminal connection information;
- rerun preflight against the current configuration;
- open Runtime only from the current project state.

## Acceptance

1. Each successful edit increments the configuration revision and survives an
   Electron restart.
2. Project switching updates the editor, Runtime authority, resource root, and
   terminal snapshot together.
3. Imported resources are copied below the active Show `resources/` directory.
4. Formal resource references never store an external absolute path.
5. Deleting a Role also removes its Instructions; deleting a Program removes
   that Program's Instructions.
6. Preflight reports actual missing assignments and missing project files.
7. No editor table, metric, terminal count, Role, Instruction, or Resource row
   is sourced from `DEMO_PROGRAMS` or prototype fixtures.

## Validation

- Static audit: every visible `<button>` in the production Renderer has an
  operation handler or an explicit disabled state.
- Browser audit: Program add, edit, revision update, move up, and delete
  confirmation were exercised against the production React Renderer.
- Persistence tests: schema 4 migration, Role and Instruction restart
  persistence, Program deletion cleanup, Role deletion cleanup, resource
  import, and Runtime recovery pass.
- Workspace result: strict TypeScript passes, 14 tests pass, and the Electron
  production build completes.

## Remaining Limits

- Native directory and file dialogs require the Electron process and cannot be
  completed in browser-only inspection; their IPC handlers and preload
  contracts are included in the successful Electron build.
- Formal Runtime creation, completed/aborted Runtime lifecycle, and exported
  run history remain later B5-B9 work. Role-filtered terminal payloads are
  completed in iteration 0006.
