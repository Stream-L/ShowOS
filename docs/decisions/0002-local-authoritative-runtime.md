# ADR 0002: Local Authoritative Runtime

Status: accepted, 2026-08-06

## Decision

The desktop application is the sole Runtime authority. It commits commands and
events locally before updating output windows or broadcasting state. Terminals
are read-only projections.

## Rationale

The show must continue when the venue network is congested or unavailable. One
writer also prevents conflicting Program states and makes recovery auditable.

## Consequences

- Network failure cannot interrupt local media or control.
- A terminal reconnects from a full versioned snapshot.
- Remote control and multi-controller failover are outside MVP and require a
  separate authority design.

