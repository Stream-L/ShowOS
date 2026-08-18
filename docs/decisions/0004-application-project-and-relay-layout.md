# ADR 0004: Separate Application, Show Projects, and Relay Deployment

Status: accepted, 2026-08-09

## Decision

Keep desktop, audience, and relay source packages in the ShowOS monorepo, but
produce independent artifacts:

- a Windows installer and optional portable desktop build;
- a static audience-web artifact embedded by desktop or served by relay;
- a container image and Compose example for the VPS relay (implemented in
  `apps/relay` and `deploy/relay`).

Installed application files live outside Show project directories. A Show is
opened by an arbitrary `.showos` directory path and remains portable between
compatible ShowOS installations. Machine credentials and relay tokens live in
the application's credential storage, not in the Show project.

## Consequences

Developers retain shared TypeScript contracts without deploying desktop code
to the VPS. Users can upgrade or reinstall ShowOS without moving show media,
and can copy a complete `.showos` directory to another machine.
