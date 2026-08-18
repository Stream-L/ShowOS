# ShowOS Barrage Relay

Optional public-network barrage bridge. The relay has no Runtime control
capability and stores no Show project or media.

## Local Run

Set `SHOWOS_RELAY_CHANNELS_JSON`, then run:

```powershell
corepack pnpm --filter @showos/protocol build
corepack pnpm --filter @showos/relay build
corepack pnpm --filter @showos/relay start
```

See `deploy/relay/.env.example` and `docs/product/barrage-relay.md` for channel
configuration and desktop connection options.
