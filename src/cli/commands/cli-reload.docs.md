# Applying an Edited Config

> Apply an edited config to a running server with `sovrium reload`, in place or with a restart on the same port, and what a refused save shows.

Use when the person asks: "apply my changes to the running app", "I edited the config, take it live", "why didn't my change show up?", "the page says Sovrium refused this save".

## Operation

No operation ships for this: the person's AI runs, in the project folder of the running server:

```console
$ sovrium reload
Configuration reloaded in place in 42 ms — open connections were kept.
$ sovrium reload --message "Add the Leads table"
Configuration reloaded — the server restarted on port 3000 in 1.4 s (automations changed); open connections were closed.
```

`reload` applies the edited config to a running server, with or without `--watch`; it finds the server through its lock file. `--message` records a note on the version kept (see **Config History and Reset**). A new Sovrium version still needs `sovrium restart`.

- Pages, components, theme or copy swap in place, with no downtime.
- `tables`, `automations`, `auth`, `agents`, `connections`, `env`, `analytics` or `buckets` restart the server on the same port, after checking the new config while the old one serves. Connections close, and requests are refused for about a boot's length.

## Constraints

- The new config is held to every start-up check, including `SOVRIUM_API_KEYS`, `SOVRIUM_FORM_FILE_UPLOADS`, `SOVRIUM_AUTOMATION_DISABLED_ACTIONS` and `exemptRoles`.
- The server refuses the config: `Sovrium refused this configuration — nothing was reloaded.`, with each problem, exit 1. The previous config keeps serving and the status file reads `rejected`.
- The restarted server cannot boot: it rolls back to the previous config, or says the server is down, exit 1.
- `reload` answers for the files as they are when it is run. While an earlier reload is still under way, it waits for that one to end, then for its own.
- No confirmation within 120 seconds: exit 1.
- A lock naming a process that is alive but serves nothing: the stale lock is removed, it says no server was serving, exit 1.

## A refused save in the browser

Under `--watch`, every open tab shows an overlay over the still-running app: `Sovrium refused this save. The previous version is still running.`

- Each finding shows its message, `path`, `sourceFile` for a `$ref` config, and the accepted values in full.
- The next accepted save reloads the page.
- A `$ref` to a missing file is watched, so creating that file is the next save.
- Production servers and `sovrium build` output carry none of this.
- Every accepted save is kept in the data directory; see **Config History and Reset**.

## Prove it live

`reload` prints `Configuration reloaded`; `status.json` (see **The Status File**) shows a higher `seq`, `state` `serving`, and `lastReload.outcome` `success` with its `summary`.
