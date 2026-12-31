# Environment Variables: Hosting Under a Supervisor

> Run under systemd, an orchestrator or a socket-activation proxy: refuse a busy port, serve on a Unix socket, exit when idle, and write JSON logs.

Use when the person asks: "run it as a systemd service", "my log collector wants JSON", "stop the server when nobody uses it", "it started on another port than the one I set".

## Operation

No operation ships for this: set the variables below in the unit's environment or a `.env` beside the config, then restart the server. A server started by hand needs none of them.

## Config

```bash
SOVRIUM_STRICT_PORT=1
SOVRIUM_LOG_FORMAT=json
SOVRIUM_IDLE_EXIT_SECONDS=900
```

## Constraints on the port

- By hand, with no `PORT`, a busy `3000` falls back to a free port.
- When the port was chosen on purpose, a busy port refuses to start with exit 1, before writing anything, naming the port and, when known, the process holding it. It is on purpose when `PORT` is set to a non-empty value (`0` still means any free port), when `SOVRIUM_STRICT_PORT` is `1` or `true` (`0` or `false` defers to the other two), or when `INVOCATION_ID` is set: systemd sets it for every unit, so a unit file is strict without saying so.
- A port is busy when another process holds it on any address the bind host reaches, or on either family's wildcard. `localhost` is checked on `127.0.0.1` and `::1`. A holder on `0.0.0.0` or `::` blocks any host, and a holder on either loopback blocks a wildcard bind. An address the machine cannot bind, such as `::1` without IPv6, is skipped.
- `SOVRIUM_BIND_HOST` sets the interface (see **Environment Variables: Server Address and Config Source**). `HOSTNAME` is not read: an IP literal in it earns one line naming `SOVRIUM_BIND_HOST=<it>`.
- Framing, private previews, cross-origin front-ends and retired hostnames (`SOVRIUM_FRAME_ANCESTORS`, `SOVRIUM_PREVIEW_TOKEN`, `SOVRIUM_CORS_ORIGINS`, `SOVRIUM_REDIRECT_HOST`) are on **Env Vars: Public Access**.

## Constraints on a socket and idle exit

- `SOVRIUM_LISTEN_UNIX`: the path of a Unix socket to serve HTTP on instead of a TCP port, created with mode `0660`. With `PORT` also set, it refuses to start. Set `BASE_URL`, since the server has no host to name.
- The lock and status files record `socketPath`; `sovrium stop` and `restart` work as usual. A clean stop removes the socket, and a stale one is removed at the next start.
- `SOVRIUM_IDLE_EXIT_SECONDS` (default unset, never): after that many seconds with no request, no running automation and none due, the server stops as on `SIGTERM` and exits 0. A whole number, at least `30`.
- A socket-activation proxy restarts it on the next connection, in a few seconds. Maintenance schedules and delayed automations catch up at the next start.

## Constraints on JSON logs

- `SOVRIUM_LOG_FORMAT` (default `text`): `json` writes one object per line for a log collector, with `time`, `level`, `message` and structured attributes, after secret redaction. Any other value but `text` refuses to start.
- Multi-line blocks stay one object. Debug and info go to stdout, warnings and errors to stderr. `LOG_LEVEL` still picks which records print. Native code writing to the streams and crash reports stay outside it. It applies to `sovrium start` only.

## Prove it live

With `SOVRIUM_LOG_FORMAT=json`, the first line `sovrium start` prints is one object such as `{"time":"2026-10-08T09:41:07.412Z","level":"info","message":"[server] listening on http://127.0.0.1:3000"}`.
