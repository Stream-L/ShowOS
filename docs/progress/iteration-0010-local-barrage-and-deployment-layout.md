# Iteration 0010: Local Barrage and Deployment Layout

Status: implemented and verified  
Date: 2026-08-09

## Delivered

- Local audience page and HTTP message endpoint on port `17650`.
- Per-Show barrage configuration with schema migrations 5 and 6.
- Blocked words, length limit, sender cooldown, anonymous-sender policy, output
  target, font size, opacity, and travel speed.
- Runtime show, hide, clear, and live visual controls. Runtime starts hidden;
  hidden messages are accepted but never replayed.
- Transparent barrage overlay in the existing main-stage and secondary-stage
  output windows.
- Append-only barrage control events persisted before snapshot broadcasts.
- One-click launcher now exposes both staff terminal and barrage services on
  private-network interfaces.
- Documented separation between source code, installed desktop application,
  portable `.showos` projects, and the future VPS relay deployment.

## Verification

- Strict TypeScript typecheck passed for domain, project-store, and desktop.
- 27 unit/integration tests passed, including v4-to-v6 migration, persisted
  configuration, control-event ordering, filtering, and hidden-message behavior.
- Electron production build completed.
- P0 JavaScript syntax checks completed.
- Browser acceptance completed at 1440x900, 1280x800, and 390x844 with no
  horizontal overflow. Runtime show/hide and the complete Program state cycle
  were exercised without closing the control window.

## Deferred

- Public VPS relay and third-party source adapters are intentionally not
  implemented in this iteration.
- Windows installer/portable packaging configuration remains a separate release
  task; the current launcher is for running from the source repository.
