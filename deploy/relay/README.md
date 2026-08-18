# Deploy ShowOS Relay

## VPS

1. Install Docker Engine and the Compose plugin.
2. Copy `.env.example` to `.env` on the VPS and replace every example secret
   with a random value of at least 16 characters.
3. Run from the repository root:

   ```bash
   docker compose -f deploy/relay/docker-compose.yml up -d --build
   ```

4. Put Nginx, Caddy, or another HTTPS reverse proxy in front of
   `127.0.0.1:17850`. SSE buffering must be disabled.
5. Verify `https://your-domain.example/healthz`.

The Compose port is deliberately bound to loopback. Do not expose port 17850
directly to the internet without TLS.

## Nginx Example

```nginx
location / {
    proxy_pass http://127.0.0.1:17850;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_buffering off;
    proxy_read_timeout 1h;
}
```

## Connect ShowOS

On the Windows control computer, double-click
`启动ShowOS-公网弹幕.cmd`, enter the public HTTPS URL, channel ID, and that
channel's subscribe token, then use the existing Runtime barrage controls.

Adapter or bot processes publish with:

```bash
curl -X POST "https://your-domain.example/v1/channels/campus-show/ingest" \
  -H "Authorization: Bearer YOUR_PUBLISH_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"source":"QQ","sourceMessageId":"123","displayName":"观众","text":"晚会加油"}'
```

Audience URL:

```text
https://your-domain.example/c/campus-show?code=YOUR_AUDIENCE_CODE
```
