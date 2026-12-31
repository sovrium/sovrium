# Server Lifecycle Management

> **Feature Area**: CLI - Server Lifecycle
> **Schema**: `src/cli/runtime/dispatch.ts` (`ParsedArgs`, `parseArgs`) + `src/cli/commands/option-parsing.ts` (the shared option/env readers)
> **E2E Specs**: `specs/cli/server-management.spec.ts`

---

## Overview

Sovrium provides server lifecycle management through lock files, stop/restart/reload commands, and stale process detection. A `lock file` tracks the running server's PID and config hash, enabling safe multi-instance prevention and graceful shutdown workflows.

---

## US-CLI-SERVER-MANAGEMENT: Server Lifecycle Management

**As a** developer,
**I want to** manage the Sovrium server lifecycle through lock files and start/stop/restart/reload commands,
**so that** I can safely run, stop, restart, and hot-reload servers while preventing port conflicts and detecting crashed instances.

### CLI Usage

```bash
# Server writes lock file on start (contains PID and config hash)
sovrium start app.yaml

# Stop the running server
sovrium stop

# Restart with the same config from the lock file
sovrium restart

# Apply an edited config: swapped in place, or restarted in place for a restart-class key
sovrium reload

# Ask the running server to write a heap snapshot into its data directory
sovrium heap-snapshot
sovrium heap-snapshot --force                  # even when memory is short
sovrium heap-snapshot --memory-limit 1200M     # a limit Sovrium cannot read
```

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                                                                                 | Status |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-SERVER-001                     | `lock file` created on server start with PID                                                                                                                                                                                                                                                              | ✅     |
| CLI-SERVER-002                     | Lock file contains config hash for change detection                                                                                                                                                                                                                                                       | ✅     |
| CLI-SERVER-003                     | Server exits and removes lock file on graceful shutdown                                                                                                                                                                                                                                                   | ✅     |
| CLI-SERVER-004                     | Reads PID from `lock file` and sends SIGTERM                                                                                                                                                                                                                                                              | ✅     |
| CLI-SERVER-005                     | Removes `lock file` after successful stop                                                                                                                                                                                                                                                                 | ✅     |
| CLI-SERVER-006                     | Reports error if no lock file found                                                                                                                                                                                                                                                                       | ✅     |
| CLI-SERVER-007                     | Stops current server and starts a new one                                                                                                                                                                                                                                                                 | ✅     |
| CLI-SERVER-008                     | Uses the same config file from the lock file                                                                                                                                                                                                                                                              | ✅     |
| CLI-SERVER-009                     | Reloads config without dropping active connections                                                                                                                                                                                                                                                        | ✅     |
| CLI-SERVER-010                     | Updates config hash in `lock file`                                                                                                                                                                                                                                                                        | ✅     |
| CLI-SERVER-011                     | Reports error if new config is invalid (keeps old config)                                                                                                                                                                                                                                                 | ✅     |
| CLI-SERVER-012                     | Detects stale lock when PID is no longer running                                                                                                                                                                                                                                                          | ✅     |
| CLI-SERVER-013                     | Cleans up stale lock and allows new server start                                                                                                                                                                                                                                                          | ✅     |
| CLI-SERVER-026                     | A lock whose process is alive but does not serve its port is stale too: `start` boots and the lock names the new server, and the process the lock named is left alone                                                                                                                                     | ✅     |
| CLI-SERVER-027                     | `stop` on a lock whose process is alive but does not serve signals nothing: it removes the lock, says no server was running, names the PID, and exits 0                                                                                                                                                   | ✅     |
| CLI-SERVER-028                     | `restart` on a lock whose process is alive but does not serve signals nothing: it removes the lock and starts the new server, leaving that process alone                                                                                                                                                  | ✅     |
| CLI-SERVER-029                     | `reload` on a lock whose process is alive but does not serve signals nothing: it removes the lock, says no server was running, names the PID, and exits 1                                                                                                                                                 | ✅     |
| CLI-SERVER-030                     | A server bound to one specific network address (not loopback, not every address) is still a serving server to `stop`: the server is signalled and exits, and `stop` says it stopped                                                                                                                       | ✅     |
| CLI-SERVER-031                     | A second `start` against a server bound to one specific network address refuses as already running, names its PID, and leaves the lock naming that server                                                                                                                                                 | ✅     |
| CLI-SERVER-032                     | `reload` against a server bound to one specific network address reloads it: the command succeeds, the lock is kept, and the server keeps answering                                                                                                                                                        | ✅     |
| CLI-SERVER-014                     | `X-Sovrium-Config` response header contains config hash                                                                                                                                                                                                                                                   | ✅     |
| CLI-SERVER-015                     | Header updates after config reload                                                                                                                                                                                                                                                                        | ✅     |
| CLI-SERVER-016                     | Refuses to start if active `lock file` exists                                                                                                                                                                                                                                                             | ✅     |
| CLI-SERVER-017                     | Error message includes PID and port of running instance                                                                                                                                                                                                                                                   | ✅     |
| CLI-SERVER-018                     | Returns from stop only after the server process has exited                                                                                                                                                                                                                                                | ✅     |
| CLI-SERVER-019                     | With `SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE=1`, EOF on stdin stops cleanly and exits 0                                                                                                                                                                                                                          | ✅     |
| CLI-SERVER-020                     | Without the variable, EOF on stdin changes nothing                                                                                                                                                                                                                                                        | ✅     |
| CLI-SERVER-021                     | The variable adds a stop trigger; SIGTERM still stops cleanly                                                                                                                                                                                                                                             | ✅     |
| CLI-SERVER-MANAGEMENT-REGRESSION-2 | A supervised sidecar stops on EOF only when it was asked to                                                                                                                                                                                                                                               | [ ]    |
| CLI-SERVER-022                     | Restart works from any working directory, not only from a Sovrium source checkout                                                                                                                                                                                                                         | ✅     |
| CLI-SERVER-023                     | Restart passes its own environment to the new server, so an explicit PORT is kept                                                                                                                                                                                                                         | ✅     |
| CLI-SERVER-MANAGEMENT-REGRESSION-3 | Restart starts the same program it runs in, from anywhere, with its environment                                                                                                                                                                                                                           | [ ]    |
| CLI-SERVER-024                     | On a plain `sovrium start`, `reload` of an edited automation applies it: the automation answers with its new definition as soon as the command returns, and the command says the server restarted                                                                                                         | ✅     |
| CLI-SERVER-025                     | On a plain `sovrium start`, `reload` of an edited page text swaps it in place: the page serves the new text as soon as the command returns, and the command says so without claiming a restart                                                                                                            | ✅     |
| CLI-SERVER-037                     | While an earlier reload is under way, `reload` answers for the files as they are when it is run: it says reloaded only once the running app has applied them                                                                                                                                              | ✅     |
| CLI-SERVER-038                     | While an earlier reload is under way, `reload` says the config is refused and exits 1 when the files as they are when it is run are refused, though the earlier reload succeeds                                                                                                                           | ✅     |
| CLI-SERVER-MANAGEMENT-REGRESSION-4 | A reload of a plain start applies the edit it reports, hot or by restart                                                                                                                                                                                                                                  | ✅     |
| CLI-SERVER-033                     | `sovrium heap-snapshot`, run from another directory, makes the running server write a V8 heap snapshot under `heap-snapshots/` in its data directory, readable by its owner only, prints the file's path, and leaves the same process answering requests; `SIGUSR2` sent to the server writes another one | ✅     |
| CLI-SERVER-034                     | When the memory left under the limit is smaller than the heap, `sovrium heap-snapshot` writes nothing, exits with an error that gives the heap and the memory left and names `--force`, and the server keeps answering                                                                                    | ✅     |
| CLI-SERVER-035                     | `sovrium heap-snapshot --force` writes the snapshot even when the memory left is smaller than the heap, and the server keeps answering                                                                                                                                                                    | ✅     |
| CLI-SERVER-036                     | With no server running, `sovrium heap-snapshot` says no server is running, exits with an error and writes nothing                                                                                                                                                                                         | ✅     |

### Stopping a supervised sidecar (`SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE`)

Every stop path above starts with a POSIX signal, and the Sovrium desktop app cannot
always send one: **Windows has no SIGTERM**, so a shell supervising this binary as a
sidecar has no portable way to ask it to stop, and is left with a kill — which skips the
socket drain, skips the cron dispose, and leaves the lock file behind for the next start
to diagnose as a stale instance ([ADR-036 D3](../../../architecture/decisions/036-desktop-app-local-development-environment.md)).

Closing the child's stdin is the portable equivalent, and it is opt-in:

| Variable                          | Meaning                                      | Default |
| --------------------------------- | -------------------------------------------- | ------- |
| `SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE` | EOF on stdin runs the same stop as `SIGTERM` | off     |

Three clauses, and the middle one is why the variable exists at all rather than the
behaviour being unconditional:

- **Set to `1`:** EOF on stdin runs the existing graceful stop — `createStopEffect`, the
  same watchdog, the same lock-file removal — and exits `0`. It is the same code path a
  signal takes, not a second shutdown implementation, so there is only ever one way for
  Sovrium to stop.
- **Unset:** EOF on stdin does nothing at all. A server is routinely launched with its
  stdin already closed or pointed at `/dev/null` — by `nohup`, by a systemd unit, by a CI
  step, by `sovrium start &` — and under those, exiting on EOF would terminate the server
  the instant it booted. That is the failure this default prevents, and it is why a spec
  asserting the opt-in behaviour is meaningless without the control asserting the other.
- **It adds a trigger; it removes none.** SIGINT and SIGTERM behave the same whether or not the variable is set, and a second stop request after one is already in flight is "an order, not a repeat" rather than racing a second `createStopEffect`.

### Implementation References

- Shutdown controller: `src/infrastructure/server/lifecycle.ts` (`createShutdownController`, `installShutdownHandlers`) — the EOF trigger sits in the same controller, behind the same set-once flag as a signal, so an EOF and a signal cannot both start a stop

- Boot wiring: `src/index.ts` (the single real call site of `installShutdownHandlers`)
- Env model: `src/domain/models/process-env/desktop.ts` (`isShutdownOnStdinCloseEnabled`)

### Reload applies the edit it reports (CLI-SERVER-024 / -025)

Per [DEC-520](../../decisions.md), on a plain `sovrium start` the signal runs the reload `--watch` runs: a render-only change is swapped into the live listener, a restart-class change (`tables`, `automations`, `auth`, `agents`, `connections`, `env`, `analytics`, `buckets`) is pre-flighted and then restarted in place on the same port, and the command prints which of the two happened only once the server has published it in `status.json`. "Without downtime" holds for the first; the second closes open connections for about the length of a boot. The observable for the automation is a webhook answering a literal, so no admin has to sign in.

### Reload answers for the files as they are when it is run (CLI-SERVER-037 / -038)

A server still reloading for an earlier save publishes that reload's verdict after the command has signalled it. Per [DEC-2208](../../decisions.md), only the verdict of a reload that began once the command had asked counts. The server always runs one: a request made during a reload is run when that one ends. The specs hold the first reload open with a TypeScript config that takes six seconds to load, so the overlap happens on every run.

### Restarting from the installed binary (CLI-SERVER-022 / -023)

`sovrium restart` stops the running instance and starts a new one in the background. It re-executes the program it is running in — `process.execPath` with `start <config>` from the compiled binary, plus the entry script when running from source — and passes its own environment through unchanged, so it works from any directory. A `PORT` set where `restart` runs is the port the new server binds, so a reverse proxy pointing at the configured port keeps its target; with `PORT` unset the port is ephemeral, and the lock file reports where it landed. The binary half is pinned by `CLI-PACKAGING-CLI-015` in the binary packaging tier, because only a compiled binary can show that nothing outside it is needed.

### Implementation References (restart)

- `handleRestartCommand` in `src/cli/commands/restart.ts`
- How the binary tells itself apart from source: `isCompiled` in `src/infrastructure/process/package-paths.ts`

### A lock whose process does not serve (CLI-SERVER-026 to -029)

A lock is written only once its listener is bound, so a PID that exists while
nothing answers on the lock's port or socket is not the server the lock
describes: a server that half-exited, or an unrelated program handed the PID
after a reboot. `start` and `dev` boot over such a lock (`-026`). Per
[DEC-1744](../../decisions.md), `stop`, `restart` and `reload` never signal that
PID either: each removes the lock and says no server was serving. `stop` exits 0
(the state the operator asked for holds), `restart` goes on to start the new
server, and `reload` exits 1 (nothing was reloaded). Every spec asserts that the
process the lock named is still alive afterwards. The same applies to a dev
session's lock, under `.sovrium/dev`.

- Shared check: `lockLiveness` in `src/infrastructure/server/lock-liveness.ts` (`'serving' | 'exited' | 'silent'`)
- Commands: `src/cli/commands/stop.ts`, `restart.ts`, `reload.ts`

### A server bound to one address (CLI-SERVER-030 to -032)

`SOVRIUM_BIND_HOST` can bind a server to ONE address of the machine, such as
its LAN address. The liveness check above reads that server as serving: the lock records the host the server bound, and the check probes the port on that address. A probe of the wildcard and loopback addresses alone would not do: on macOS a bind on those succeeds while another socket holds the same port on one specific address, where Linux refuses it. Each spec binds the first non-internal IPv4
address the machine reports and is skipped when there is none, so it never
depends on a particular network.

A lock that records no host is probed on the wildcard and loopback addresses, and a live pid that serves nothing where its lock says is `silent` (CLI-SERVER-026 to -029).

### A heap snapshot of a running server (CLI-SERVER-033 to -036)

A server whose memory grows needs a safe way to look at its heap in production. Per [DEC-1750](../../decisions.md), `sovrium heap-snapshot` finds the server through the lock file, as `reload` does, and signals it with `SIGUSR2`; the server writes the file itself. `SIGUSR2` sent directly (`systemctl kill -s USR2 sovrium`) does the same. The runtime figures that show a leak coming are on `/api/metrics` (`as-developer/infrastructure/observability.md`, OBS-METRIC-SCRAPE-009 and -010).

```bash
sovrium heap-snapshot
# Heap snapshot written: /var/lib/sovrium/.sovrium/heap-snapshots/2026-12-07T09-14-03Z-41822.heapsnapshot
```

- **Where.** `<data directory>/heap-snapshots/`, the server's own data directory whatever the shell running the command has set; the directory `0700`, the file `0600`. The V8 `.heapsnapshot` format, which a browser's developer tools open (Memory tab, Load). The file is written under a temporary name and renamed, so a half-written file never carries the `.heapsnapshot` name.
- **No port.** No inspector or debug port is opened, and no HTTP route asks for or serves a snapshot.
- **The pause.** Writing stops the main thread for as long as it takes, seconds on a large heap. Requests wait and are answered after; the process, its pid and its connections stay.
- **Memory.** A snapshot can need as much memory again as the heap. When the memory left under the server's limit (on Linux the lower of its cgroup's `memory.high` and `memory.max`, less what the cgroup uses; elsewhere the machine's available memory, reclaimable memory included) is smaller than the heap, nothing is written: the command exits 1 with the heap and the memory left, and names `--force`. The server logs the refusal too, so a bare `SIGUSR2` leaves a trace.
- **`--force`** writes it anyway: the operator accepts that the supervisor may kill the process.
- **`--memory-limit <size>`** (`512M`, `2G`) states a limit Sovrium cannot read: a VM, a container runtime on macOS, a supervisor that is not a cgroup. The lower of it and the limit Sovrium reads applies. The specs drive the refusal with it, the same way on macOS and Linux, with no real cgroup limit.
- **A secret.** A snapshot holds whatever the server had in memory: records, sessions, keys. It is the operator's to delete after analysis; the engine never prunes it, and a GDPR erasure does not reach a snapshot already written.

- Command: `src/cli/commands/heap-snapshot.ts`
- Memory reading: `src/infrastructure/process/host-resources-live.ts`; the refusal is one pure decision (heap, memory left, limit stated, force), unit-tested on its own

---

## Coverage Summary

| User Story               | Title                       | Spec Count               | Status   |
| ------------------------ | --------------------------- | ------------------------ | -------- |
| US-CLI-SERVER-MANAGEMENT | Server Lifecycle Management | 38 @spec + 1 @regression | Complete |
| **Total**                |                             | **39 tests**             |          |
