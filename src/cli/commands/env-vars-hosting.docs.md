# Environment Variables: Hosting Under a Supervisor

> A developer machine and a supervised host want opposite things from the same situation. These variables tell Sovrium which one it is running on.

A server started by hand needs none of these. They matter under systemd, an orchestrator or a socket-activation proxy, behind a proxy that expects the app in one exact place.

```bash
SOVRIUM_STRICT_PORT=1
SOVRIUM_LOG_FORMAT=json
```

:::details When a signed-in reader's page arrives in parts

- Each section is sent as soon as its data is read. The frame comes first, then each section in page order. The answer carries `X-Accel-Buffering: no`, so nginx passes each part on.
- Only sections drawn from an automation, a read model or another endpoint arrive late. A section bound to one of the app's tables is read before the page starts.
- A proxy that buffers anyway still delivers the whole page, only later.
- It is gzip-encoded for every client that accepts gzip, whatever its size, and carries no `X-Eco-Index` grade.
- A visitor's page, a static build's page and a `HEAD` answer are never sent in parts.

:::

| Variable                               | Default       | Description                                                                                                                                                                                                                                         |
| -------------------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOVRIUM_STRICT_PORT`                  | unset         | `1` or `true` makes a busy default port refuse to start instead of falling back to a free one; implied under systemd                                                                                                                                |
| `SOVRIUM_LISTEN_UNIX`                  | unset         | Path of a Unix socket to serve HTTP on instead of a TCP port, created with mode `0660`; refuses to start alongside a `PORT`                                                                                                                         |
| `SOVRIUM_IDLE_EXIT_SECONDS`            | unset (never) | Exit cleanly after this many seconds with no request, no running automation and no scheduled automation due; a whole number, at least `30`                                                                                                          |
| `SOVRIUM_FORMS_AUDIENCE`               | `everyone`    | `signed-in` refuses to serve any form everyone may answer, naming each; any other value but `everyone` refuses to start                                                                                                                             |
| `SOVRIUM_BREACHED_PASSWORDS_FILE`      | unset         | A breach list in the Pwned Passwords format (`SHA-1:count` lines ordered by hash) that `rejectBreachedPasswords` checks new passwords against; read on this machine, never loaded whole                                                             |
| `SOVRIUM_BREACHED_PASSWORDS_RANGE_URL` | unset         | A range service for the same check (`https`, or plain `http` to this machine); it receives only the first five characters of a password's SHA-1                                                                                                     |
| `SOVRIUM_LOG_FORMAT`                   | `text`        | `json` writes one JSON object per line instead of text; any other value but `text` refuses to start                                                                                                                                                 |
| `SOVRIUM_REQUEST_IDLE_TIMEOUT_S`       | `10`          | Seconds the server may stay silent on a request that sent no body, or whose body stopped arriving, before it gives up and answers `503`; a whole number from `1` to `255`                                                                           |
| `SOVRIUM_REALTIME_RECHECK_SECONDS`     | `30`          | Seconds between two checks of every open live connection's session and access, so a session that timed out, or access changed outside the app, closes its connection within that time; a whole number from `1` to `300`, any other value keeps `30` |

The server already gzips its answers; your proxy need not. Framing, private previews, cross-origin front-ends and retired hostnames (`SOVRIUM_FRAME_ANCESTORS`, `SOVRIUM_PREVIEW_TOKEN`, `SOVRIUM_CORS_ORIGINS`, `SOVRIUM_REDIRECT_HOST`) are in **Env Vars: Public Access**.

## A busy port

By hand, with no `PORT`, a busy `3000` falls back to a free port. When the port was chosen on purpose, a busy port refuses to start with exit 1, naming the port and, when known, the process holding it:

- `PORT` is set to a non-empty value;
- `SOVRIUM_STRICT_PORT` is `1` or `true`;
- `INVOCATION_ID` is set: systemd sets it for every unit, so a unit file is strict without saying so.

Nothing is written before the refusal. `PORT=0` still means any free port. `SOVRIUM_STRICT_PORT=0` or `false` defers to the other two signals.

:::details What counts as busy

A port is busy when another process holds it on any address the bind host reaches, or on either family's wildcard. `localhost` is checked on `127.0.0.1` and `::1`. A holder on `0.0.0.0` or `::` blocks any host, and a holder on either loopback blocks a wildcard bind. An address the machine cannot bind, such as `::1` without IPv6, is skipped.

:::

## The interface

`SOVRIUM_BIND_HOST` sets the interface, and the transport posture in **Env Vars: Core**. `HOSTNAME` still works while it is unset, with one warning per boot: shells export the machine name under that name, which can bind an unintended or unresolvable address. A value other than `localhost` or an IP literal refuses to start.

## What the startup banner warns about

None of these stops the server:

- **`TRUSTED_PROXY_HOPS` set on a loopback server with no public `BASE_URL`**: it still behaves as local. Set `BASE_URL`.
- **An `https` `BASE_URL` without `TRUSTED_PROXY_HOPS`**: every visitor shares the proxy's address for rate limits. Set `TRUSTED_PROXY_HOPS`.
- **Password sign-in with no mail transport on a public origin**: `Email sending disabled`, since resets cannot be delivered.
- **A multi-language app with no `BASE_URL`**: pages without an absolute `canonical` publish no `hreflang` alternates. Set `BASE_URL`. A `sovrium dev` session leaves this row out.

A loopback server with neither variable set answers only names pointing at the machine (`localhost`, `127.0.0.1`, `[::1]`, its bind address, `*.localhost`) and `404` to others. The first request under another name, or over `https`, logs a warning naming both variables.

## A Unix socket instead of a port

`SOVRIUM_LISTEN_UNIX` serves HTTP on a socket with mode `0660`. The lock and status files record `socketPath`; `sovrium stop` and `restart` work as usual. A clean stop removes the socket, and a stale one is removed at the next start. Set `BASE_URL`, since the server has no host to name. With `PORT` also set, it refuses to start.

## A database that is not there yet

An unreachable database at boot does not stop the server. It binds its port and answers `503` with `Retry-After` everywhere, retrying from one second up to every 30. `/api/health` reports `{ "status": "degraded", "checks": { "db": "error" } }`. When the database answers, the boot completes in place.

The `listening on` line ends with `(degraded: database unreachable)`. A readiness probe should accept `503` as started, or the unit restarts into the same state. A refused config or unsupported `DATABASE_URL` still exits 1.

## Exiting when idle

With `SOVRIUM_IDLE_EXIT_SECONDS`, after that many seconds with no request, no running automation and none due, the server stops as on `SIGTERM` and exits 0. A socket-activation proxy restarts it on the next connection, in a few seconds. Maintenance schedules and delayed automations catch up at the next start.

## A slow answer

A request with no body, or whose body stopped arriving, gets `503` with `Retry-After` after `SOVRIUM_REQUEST_IDLE_TIMEOUT_S` seconds of silence. The work goes on, and its answer is discarded. Each cut logs:

```text
Warning: [server] request cut after 10003 ms by the 10 s idle guard, answered 503: GET /api/automations/monthly-report/webhook (raise SOVRIUM_REQUEST_IDLE_TIMEOUT_S)
```

Widen the guard, or use `respondImmediately`, for a slow-by-design `GET`, such as a webhook building a large report. Past 30 seconds, also raise `API_TIMEOUT_MS`, which answers `504`. Event streams and WebSockets are not affected.

:::details Limits of the idle guard

- **It measures silence.** A body arriving at 1 KiB per second of the guard or more restarts it, so a large form or import on a slow link is not cut. Once the body has arrived, the handler answers within `API_TIMEOUT_MS`.
- **The `503`** carries the usual error body, with `code: SERVICE_UNAVAILABLE`, so a proxy in front relays it instead of its own `502`. After it, the server closes the connection at once.
- **Nothing is written after the answer.** A record write, an import chunk or a form submission still running when the guard or `API_TIMEOUT_MS` answers rolls back, and its files are removed. Each such stop logs one warning.
- **The value** is a whole number of seconds from `1` to `255`; anything else refuses to start. Above `251`, the answer comes at 251 seconds, ahead of the connection's hard limit.
- **A body that never finishes.** Every request must deliver its body within `API_TIMEOUT_MS`, or it is answered `503`, and the warning names `API_TIMEOUT_MS`.
- **A bucket upload** is cut only when less than 1 KiB per second arrives over `API_TIMEOUT_MS`, or after `BUCKET_UPLOAD_TIMEOUT_MS` (ten minutes) in all. The same ceiling bounds storing it.
- **A file sent through a hosted form** must arrive within `API_TIMEOUT_MS`, however steadily. Send large files to a bucket instead.
- **Other deadlines.** A chat dictation waits up to `STT_TIMEOUT_MS`, a function endpoint 30 seconds, a read model 20 seconds, and a streamed chat turn up to `AI_CHAT_STREAM_TIMEOUT` (60 seconds unset) for its first token.
- **A process held by a code step that never yields** is closed a few seconds after the guard.
- **With `SENTRY_DSN` set**, each cut is also reported as an error naming the method and route.

:::

## A memory limit

On Linux, the heap is sized against the container or unit limit (`MemoryMax=`), which covers the whole process. On a small limit, lower `ECO_PAGE_CACHE_MAX_MB` and set `BUN_JSC_forceRAMSize` to about three quarters of the limit in bytes (`402653184` under 512 MiB). Code steps share the limit. See **Database Infrastructure**, "Running in a small container".

## Housekeeping lines

A sweep logs a line only when it deleted something, or when it failed. At boot, one line names the minute of the hour your app's hourly jobs run at, and which of them it has:

```text
[scheduler] hourly maintenance runs at minute 17 of each hour (form drafts, account purge)
```

Form drafts appear when a form saves drafts, the failure roll-up when the app has automations, the account purge when it has `auth`. An app with none of them prints no such line.

## JSON logs

`SOVRIUM_LOG_FORMAT=json` writes one object per line for a log collector, with `time`, `level`, `message` and structured attributes, after secret redaction:

```json
{
  "time": "2026-10-08T09:41:07.412Z",
  "level": "info",
  "message": "[server] listening on http://127.0.0.1:3000"
}
```

Multi-line blocks stay one object. Debug and info go to stdout, warnings and errors to stderr. `LOG_LEVEL` still picks which records print. Native code writing to the streams and crash reports stay outside it. It applies to `sovrium start` only.

## Signing in with Sovrium Cloud

Sovrium Cloud sets `SOVRIUM_PLATFORM_SSO_ISSUER`, `SOVRIUM_PLATFORM_SSO_CLIENT_ID`, `SOVRIUM_PLATFORM_SSO_CLIENT_SECRET` and `SOVRIUM_PLATFORM_SSO_ADMIN_SUBJECT`, so the owner opens the console with their Cloud account. Setting only some refuses to boot. See **User Management**.

## Every form behind a sign-in

With `SOVRIUM_FORMS_AUDIENCE=signed-in`, every form everyone may answer (no `access`, or `access.require: all`) is refused at start, on a watched reload, and by `sovrium validate` when the variable is set there. The message names each form, and an `embed.enabled` form with that second reason. Pages are not covered.

## A breach list for new passwords

With `rejectBreachedPasswords: true`, set one of the two breach-list variables; with both, the file wins. See [Email and Password](/en/docs/auth-email-password).

:::details When the breach list refuses to start

- **Neither variable set** with `rejectBreachedPasswords: true`: both are named.
- **A file that is missing, unreadable or not ordered by hash**: its variable is named.

:::

## Supervising other Sovrium apps

A fleet agent app supervises other apps' systemd units through the `instance` actions. Other apps leave these unset.

| Variable                             | Default                    | Description                                                                                                          |
| ------------------------------------ | -------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `SOVRIUM_HOST_ACTIONS`               | unset (off)                | `1` or `true` enables the `instance` actions. With it set, an app that can run `code/runTypescript` refuses to boot  |
| `SOVRIUM_INSTANCES_DIR`              | unset                      | Directory holding one folder per supervised app: its releases, `current`, `env` and `status.json`                    |
| `SOVRIUM_BUNDLE_PUBLIC_KEYS`         | unset                      | `<id>:<base64>[,…]`: the Ed25519 public keys a release must be signed with, also read by `crypto/verify` `keyId`     |
| `SOVRIUM_SYSTEMCTL_PATH`             | `systemctl`                | The `systemctl` binary the actions run                                                                               |
| `SOVRIUM_JOURNALCTL_PATH`            | `journalctl`               | The `journalctl` binary `instance/logs` runs                                                                         |
| `SOVRIUM_ENGINES_DIR`                | `/var/lib/sovrium/engines` | The engine store: one `<version>/sovrium` per Sovrium release a supervised app runs on                               |
| `SOVRIUM_UPDATE_DOWNLOAD_HOST`       | `github.com`               | Host Sovrium releases are downloaded from, by `instance/engineInstall` and `sovrium update`, reached over HTTPS      |
| `SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS` | `10000`                    | How long `instance/health` waits for an app to answer, in milliseconds, 100 to 60000; another value refuses the boot |

Set it only on a host dedicated to supervising. See **Instance Actions**.

## An app that resets itself

| Variable            | Default     | Description                                                                                                                                                                          |
| ------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SOVRIUM_SELF_SEED` | unset (off) | Switches on the `app/seed` automation action: `reset` allows every mode, any other value allows `if-empty` and `upsert` only; unset, an automation holding the step is not scheduled |

A template shipping a nightly reset cannot wipe an app built from it unless the host allows it. An automation whose step is not allowed is not scheduled, and named once at boot. See **App Actions**.

## Security switches

Each refuses to start on an unknown value, naming the variable. See [Security hardening](/en/docs/security-hardening).

| Variable                                | Default | Description                                                                                                          |
| --------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------- |
| `SOVRIUM_FORM_FILE_UPLOADS`             | `on`    | `off` takes no file on any form: an app whose form asks for one refuses to start                                     |
| `SOVRIUM_AUTOMATION_DISABLED_ACTIONS`   | —       | Action kinds the instance does not run (`code`, `http.post`); an app whose steps or agents name one refuses to start |
| `SOVRIUM_API_KEYS`                      | `on`    | `off` ignores every API key and answers the key endpoints `404`; the keys are kept                                   |
| `SOVRIUM_SECURITY_EVENTS_SYSLOG`        | —       | `udp://`, `tcp://` or `tls://host:port`, a host name or an address: security events as RFC 5424 `authpriv` messages  |
| `SOVRIUM_SECURITY_EVENTS_OTLP_ENDPOINT` | —       | An OTLP/HTTP logs URL, used as written, receiving security events only                                               |
| `SOVRIUM_SECURITY_EVENTS_OTLP_HEADERS`  | —       | `name=value` pairs sent to that endpoint; a secret, never logged                                                     |
