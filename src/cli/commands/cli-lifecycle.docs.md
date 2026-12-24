# Lifecycle Commands

> Run and control a server with `start`, `stop` and `restart`, and the lock file that ties them together.

Use when the person asks: "start my app", "stop the server", "restart the app", "it says the port is already in use", "the server won't stop".

## Operation

No operation ships for this: the person's AI runs, in the project folder:

```console
$ PORT=8080 sovrium start app.yaml
$ sovrium restart
$ sovrium stop
Server stopped.
```

`start` writes a lock file at boot (PID, port, bind host, config path). `stop`, `restart` and `reload` find the server through it, so the config is never named again. To apply an edited config without a restart, see **Applying an Edited Config**.

## `sovrium start`

`Usage: sovrium start [config] [options]`. `sovrium app.yaml` is the same as `sovrium start app.yaml`; `--watch` reloads on a config change.

- The port is `PORT`, default `3000`, on `SOVRIUM_BIND_HOST`, default `localhost`.
- With `PORT` unset and `3000` taken, it binds a free port and prints the real URL after `Warning: [server] Port 3000 in use; using an OS-assigned port (see URL below).`
- A lock left by a crashed process is removed automatically.
- To redirect an old hostname to a new origin, see `SOVRIUM_REDIRECT_HOST` in **Environment Variables: Framing, Public Dev and Draft Languages**.

## Constraints on `start`

Each refusal exits 1 and changes nothing:

- A config `sovrium validate` refuses, with the same sentence, before any table is migrated. No bug report is offered: fix the config.
- A busy port chosen on purpose (`PORT` set, `SOVRIUM_STRICT_PORT=1`, or under systemd), so a proxy never points at nothing.
- Another instance holds the lock: `Error: Server already running (PID: 12345, port: 3000)`.

## `sovrium stop`

- It sends `SIGTERM`, waits up to 5 seconds for the process to exit, removes the lock, prints `Server stopped.` and exits 0. A lock file that survives a `stop` means the server is still up.
- On `SIGTERM` or `Ctrl-C`, the server finishes in-flight requests, closes streams, and exits, usually in under a second, so `docker stop` and systemd never need `SIGKILL`. A second `Ctrl-C` exits at once.
- The recorded PID no longer exists: `Server was not running — removed a stale lock file for PID 12345.`
- The recorded PID is alive but serves nothing on its port or socket (for example after a reboot): `stop`, `restart` and `reload` never signal it; they remove the stale lock and say no server was serving. `stop` exits 0, `reload` exits 1, `restart` starts the new server.
- The server is alive after 5 seconds: exit 1, the lock is kept, and it prints `Error: Server (PID 12345) did not exit within 5s after SIGTERM.` and `Force it with 'kill -9 12345', then run 'sovrium stop' again to clear the lock.`
- No lock file: exit 1, and it says to start one.

## `sovrium restart`

`sovrium restart` reuses the running instance's config; `sovrium restart app.yaml` swaps in a different one.

- It stops the server as `stop` does, then relaunches the same program detached, in `restart`'s own environment. A `PORT` set there is used; otherwise it picks a free port and prints it.
- Connections drop, so prefer `reload` for a config change.
- If the old server outlives 5 seconds, no replacement starts and the old one keeps its lock.

## Prove it live

After `start`, the printed URL answers in a browser; after `stop`, the lock file is gone and the URL no longer answers.
