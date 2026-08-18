# ADR 0003: Portable Show Project with SQLite

Status: accepted, 2026-08-06

## Decision

Store each Show in a portable `.showos` directory containing a small JSON
manifest, a SQLite database, local resources, Runtime exports, and backups.
The directory path is the unit opened by the application. Files placed under
`resources/` are discovered by scanning; importing copies external files into
that directory. Formal Runtime assignments cannot retain external absolute
paths.

## Rationale

Separate Show directories preserve copy/backup/migration behavior. SQLite adds
transactional editing, constraints, ordered Runtime events, and reliable
migrations that a collection of loosely related JSON files would have to
reimplement.

## Consequences

- Resource paths are relative and constrained to the project directory.
- Resource scanning reconciles project files with indexed Resource records.
- A clean SQLite checkpoint is required before packaging or copying from inside
  ShowOS.
- Persisted schema changes require explicit migrations and pre-migration backup.
