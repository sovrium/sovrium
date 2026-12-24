# Environment Variables: Startup Warnings and Small Hosts

> Read what the startup banner and the log say about a host, start before the database is reachable, and fit the server into a small memory limit.

Use when the person asks: "what does this warning at startup mean", "the app answers 503 after a reboot", "run it in a 512 MB container", "what is the hourly maintenance line".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart the server.

## Config

```bash
BASE_URL=https://crm.example.com
TRUSTED_PROXY_HOPS=1
ECO_PAGE_CACHE_MAX_MB=16
BUN_JSC_forceRAMSize=402653184   # about 3/4 of a 512 MiB limit
```

## Constraints on banner warnings

None of these stops the server:

- `TRUSTED_PROXY_HOPS` set on a loopback server with no public `BASE_URL`: it still behaves as local. Set `BASE_URL`.
- An `https` `BASE_URL` without `TRUSTED_PROXY_HOPS`: every visitor shares the proxy's address for rate limits. Set `TRUSTED_PROXY_HOPS`.
- Password sign-in with no mail transport on a public origin: `Email sending disabled`, since resets cannot be delivered.
- A multi-language app with no `BASE_URL`: pages without an absolute `canonical` publish no `hreflang` alternates. Set `BASE_URL`. A `sovrium dev` session leaves this row out.
- A loopback server with neither variable set answers only names pointing at the machine (`localhost`, `127.0.0.1`, `[::1]`, its bind address, `*.localhost`) and `404` to others. The first request under another name, or over `https`, logs a warning naming both variables.

## Constraints on a database that is not there yet

- An unreachable database at boot does not stop the server. It binds its port and answers `503` with `Retry-After` everywhere, retrying from one second up to every 30. `/api/health` reports `{ "status": "degraded", "checks": { "db": "error" } }`. When the database answers, the boot completes in place.
- The `listening on` line ends with `(degraded: database unreachable)`. A readiness probe should accept `503` as started, or the unit restarts into the same state.
- A refused config or an unsupported `DATABASE_URL` still exits 1.

## Constraints on memory and housekeeping

- On Linux, the heap is sized against the container or unit limit (`MemoryMax=`), which covers the whole process. On a small limit, lower `ECO_PAGE_CACHE_MAX_MB` and set `BUN_JSC_forceRAMSize` to about three quarters of the limit in bytes (`402653184` under 512 MiB). Code steps share the limit. See **Database Infrastructure**, "Running in a small container".
- A sweep logs a line only when it deleted something, or when it failed. At boot, one line names the minute of the hour the hourly jobs run at, and which of them the app has: `[scheduler] hourly maintenance runs at minute 17 of each hour (form drafts, account purge)`.
- Form drafts appear when a form saves drafts, the failure roll-up when the app has automations, the account purge when it has `auth`. An app with none of them prints no such line.

## The daily release check

`sovrium start` asks GitHub at most once a day for the newest release and the published security advisories, and writes a notice to stderr when a newer release exists or a published advisory covers the version you run. The two requests carry no instance id. `sovrium update --check` gives the same answer on demand.

- `SOVRIUM_UPDATE_CHECK` (default `auto`): `off` stops the release check `sovrium start` makes at most once a day; `on` forces it. `auto` checks on a released binary and skips a development build. `SOVRIUM_DISABLE_NETWORK=1` turns it off whatever the value.
- `SOVRIUM_UPDATE_API_HOST` (default `api.github.com`): the API host both reads go to: the newest release and the published advisories, for this check and `sovrium update`.

## Prove it live

Stop the database and start the server: `curl -i /api/health` answers `503` with `"db": "error"`; start the database and the same call answers `200` without a restart.
