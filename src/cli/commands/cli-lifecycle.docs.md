# Lifecycle Commands

> Run and control a server with `start`, `stop`, `restart` and `reload` (which applies an edited config to a running server), plus the lock file that ties the four together and the status file a running instance publishes about itself.

`start` runs the server. `stop`, `restart` and `reload` find it through the lock file it writes at boot (PID, port, bind host, config path), so you never name the config again.

```bash
sovrium start app.yaml
sovrium reload
sovrium stop
```

## `sovrium start`

```text
Usage: sovrium start [config] [options]
```

```bash
sovrium start app.yaml          # explicit
sovrium app.yaml                # implicit, identical
sovrium start app.yaml --watch  # reload on config change

PORT=8080 sovrium start app.yaml
```

The port is `PORT`, default `3000`, on `SOVRIUM_BIND_HOST`, default `localhost`. With `PORT` unset and `3000` taken, it binds a free port and prints the real URL:

```text
13:19:04 Warning: [server] Port 3000 in use; using an OS-assigned port (see URL below).
```

A lock left by a crashed process is removed automatically. To redirect an old hostname to a new origin, see `SOVRIUM_REDIRECT_HOST` in **Env Vars: Hosting**.

:::details When `start` refuses

Each refusal exits 1 and changes nothing.

- **A config `sovrium validate` refuses**, with the same sentence, before any table is migrated. No bug report is offered: fix the config.
- **A busy port chosen on purpose** (`PORT` set, `SOVRIUM_STRICT_PORT=1`, or under systemd), so a proxy never points at nothing.
- **Another instance holds the lock**: `Error: Server already running (PID: 12345, port: 3000)`.

:::

## `sovrium stop`

It sends `SIGTERM`, waits up to 5 seconds for the process to exit, removes the lock, prints `Server stopped.` and exits 0. A lock file that survives a `stop` means the server is still up.

On `SIGTERM` or `Ctrl-C`, the server finishes in-flight requests, closes streams, and exits, usually in under a second, so `docker stop` and systemd never need `SIGKILL`. A second `Ctrl-C` exits at once.

:::details When `stop` does not stop

- **The recorded PID no longer exists**: `Server was not running — removed a stale lock file for PID 12345.`
- **The recorded PID is alive but serves nothing.** If the lock names a process that is alive but serves nothing on its port or socket (for example after a reboot), `stop`, `restart` and `reload` never signal it: they remove the stale lock and say no server was serving; `stop` exits 0, `reload` exits 1, `restart` starts the new server.
- **The server is alive after 5 seconds.** It exits 1 and keeps the lock:

  ```text
  Error: Server (PID 12345) did not exit within 5s after SIGTERM.

  Force it with 'kill -9 12345', then run 'sovrium stop' again to clear the lock.
  ```

- **No lock file.** It exits 1 and says to start one.

:::

## `sovrium restart`

```bash
sovrium restart          # same config as the running instance
sovrium restart app.yaml # swap in a different config
```

It stops the server as `stop` does, then relaunches the same program detached, in `restart`'s own environment. A `PORT` set there is used; otherwise it picks a free port and prints it. Connections drop, so prefer `reload` for a config change. If the old server outlives 5 seconds, no replacement starts and the old one keeps its lock.

## `sovrium reload`

```console
$ sovrium reload
Configuration reloaded in place in 42 ms — open connections were kept.
$ sovrium reload
Configuration reloaded — the server restarted on port 3000 in 1.4 s (automations changed); open connections were closed.
```

`reload` applies your edited config to a running server, with or without `--watch`. A new Sovrium version still needs `restart`.

- **Pages, components, theme or copy** swap in place, with no downtime.
- **`tables`, `automations`, `auth`, `agents`, `connections`, `env`, `analytics` or `buckets`** restart the server on the same port, after checking the new config while the old one serves. Connections close, and requests are refused for about a boot's length.

The new config is held to every start-up check, including `SOVRIUM_API_KEYS`, `SOVRIUM_FORM_FILE_UPLOADS`, `SOVRIUM_AUTOMATION_DISABLED_ACTIONS` and `exemptRoles`. `--message` records a note on the version kept (see **Undo and Reset**).

:::details When `reload` exits 1

- **The server refuses the config**: `Sovrium refused this configuration — nothing was reloaded.`, with each problem. The previous config keeps serving and the status file reads `rejected`.
- **The restarted server cannot boot.** It rolls back to the previous config, or says the server is down.
- **No confirmation within 120 seconds.**

:::

## The status file

Every run writes `status.json` beside the lock file (`SOVRIUM_LOCK_DIR`, else `SOVRIUM_DATA_DIR`, else `./.sovrium/`). It answers what the lock cannot: was my last edit taken? Supervisors, CI steps and AI clients poll it. Writes are atomic.

```json
{
  "seq": 1,
  "state": "serving",
  "pid": 44051,
  "port": 5391,
  "configHash": "55435833ce83",
  "configPath": "/srv/invoices/app.yaml",
  "updatedAt": "2026-09-22T19:42:23.924Z"
}
```

| Field        | Meaning                                                                                                                                                                             |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `seq`        | A counter incremented on every write. A successful save begins and ends at `serving`, so a poller comparing `state` alone sees no change; `seq` is what tells it something happened |
| `state`      | `serving`, `rejected` or `down`; see below                                                                                                                                          |
| `pid`        | The instance's process id, the same value the lock file carries, so a reader can check the process is alive before trusting `port`                                                  |
| `port`       | The bound port. This is how a shell finds the app again after a restart-class reload rebinds it. Replaced by `socketPath` when the server listens on a Unix socket                  |
| `configHash` | Exactly the value the server sends as the `X-Sovrium-Config` response header, so a page in a browser and the file on disk can be compared directly                                  |
| `configPath` | Absolute path of the config root. Empty for an inline `APP_SCHEMA` config, which has no file                                                                                        |
| `updatedAt`  | ISO 8601 instant of this write                                                                                                                                                      |
| `lastReload` | Absent until the first save under `--watch` or the first `sovrium reload`; from then on it describes the most recent one                                                            |

| `state`    | Meaning                                                                                      |
| ---------- | -------------------------------------------------------------------------------------------- |
| `serving`  | Serving, and the last save (if there was one) was applied                                    |
| `rejected` | Serving, and the last save was refused. The configuration on disk is **not** the one running |
| `down`     | Nothing is listening: a save failed, and the previous configuration would not boot either    |

`lastReload` carries `at`, `kind` (`hot` or `restart`), `reason` (the key that forced a restart), `durationMs`, `outcome`, and on failure `phase` and `findings`:

| `outcome`     | What happened to the listener                                                                   |
| ------------- | ----------------------------------------------------------------------------------------------- |
| `success`     | The save was applied                                                                            |
| `kept`        | Nothing was stopped: the previous configuration is still serving                                |
| `rolled-back` | The server was stopped, the new configuration would not boot, and the previous one was restored |
| `down`        | The rollback failed too. Nothing is listening                                                   |

`phase` says where the save stopped: `load` (the config), `preflight` (environment refusals, a change the live database would reject, or a database the checks cannot reach; always `kept`), or `boot`. `findings` has the shape of `sovrium validate --json` and never carries your config's values.

A refused save keeps the server up, and `configHash` still names the running config:

```json
{
  "seq": 3,
  "state": "rejected",
  "pid": 44390,
  "port": 5392,
  "configHash": "8bef4c1355f2",
  "configPath": "/srv/invoices/app.yaml",
  "lastReload": {
    "at": "2026-09-22T19:42:46.460Z",
    "durationMs": 5,
    "outcome": "kept",
    "phase": "load",
    "findings": [
      {
        "path": "pages[0].components[0]",
        "message": "Unknown property 'tag' on component type 'text'",
        "severity": "error"
      }
    ]
  },
  "updatedAt": "2026-09-22T19:42:46.460Z"
}
```

A clean stop deletes the file with the lock; to tell a stop from a crash, check whether `pid` is alive. An unwritable directory costs a log warning, never the server.

## A refused save in the browser

Under `--watch`, every open tab shows an overlay over the still-running app:

```text
Sovrium refused this save. The previous version is still running.
```

Each finding shows its message, `path`, `sourceFile` for a `$ref` config, and the accepted values in full. The next accepted save reloads the page. A `$ref` to a missing file is watched, so creating that file is the next save. Production servers and `sovrium build` output carry none of this.

Every accepted save is kept in the data directory; see **Undo and Reset**.
