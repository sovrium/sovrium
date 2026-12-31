# The Status File

> The `status.json` a running server writes beside its lock file, which says whether the last edit was taken, and what the app now runs.

Use when the person asks: "was my last change applied?", "is the app running?", "which port is it on now?", "what did my last save change?".

## Operation

No operation ships for this: the person's AI reads the file, in the data directory of the running server:

```console
$ cat .sovrium/status.json
{"seq":1,"state":"serving","pid":44051,"port":5391,"configHash":"55435833ce83","configPath":"/srv/invoices/app.yaml","reloadsOnSave":true,"updatedAt":"2026-09-22T19:42:23.924Z"}
```

Every run writes `status.json` beside the lock file (`SOVRIUM_LOCK_DIR`, else `SOVRIUM_DATA_DIR`, else `./.sovrium/`). Supervisors, CI steps and AI clients poll it. Writes are atomic.

## The fields

- `seq`: a counter incremented on every write. A successful save begins and ends at `serving`, so a poller comparing `state` alone sees no change; `seq` says something happened.
- `state`: `serving` (the last save, if any, was applied), `rejected` (serving, but the last save was refused: the configuration on disk is **not** the one running), or `down` (nothing is listening: a save failed, and the previous configuration would not boot either).
- `pid`: the process id, the same value the lock file carries; check the process is alive before trusting `port`.
- `port`: the bound port, how a shell finds the app again after a restart-class reload rebinds it. Replaced by `socketPath` when the server listens on a Unix socket.
- `configHash`: exactly the value the server sends as the `X-Sovrium-Config` response header, so a page in a browser and the file on disk compare directly.
- `configPath`: absolute path of the config root. Empty for an inline `APP_SCHEMA` config.
- `updatedAt`: ISO 8601 instant of this write.
- `reloadsOnSave`: `true` when a save reloads the instance (`--watch`, `sovrium dev`), else `false`. A change written while it is `false` shows only after a restart.

## The last reload

`lastReload` is absent until the first save under `--watch` or the first `sovrium reload`; then it describes the most recent one. It carries `at`, `kind` (`hot` or `restart`), `reason` (the key that forced a restart), `durationMs`, `outcome`, `graphHash`, on success `summary`, and on failure `phase` and `findings`.

- `at`: the instant the reload ended. Less `durationMs`, it is the instant the reload began: one that began before your save may not have read it.
- `outcome`: `success` (applied), `kept` (nothing was stopped: the previous configuration still serves), `rolled-back` (the server was stopped, the new configuration would not boot, the previous one was restored), `down` (the rollback failed too; nothing is listening).
- `summary`: what the save changed in the app's own words, within 500 bytes, such as `Added the kinds of things Leads.`: the line to pass on to the person. It names kinds of things, pages and automations, never a configuration path.
- `graphHash`: an opaque value naming the content this reload read, applied or refused: the root and every file it links to, or the root alone when a linked file is missing, cannot be read or does not parse. The same content gives the same value. `sovrium op` and the operation tools of `sovrium mcp` use it to wait for the reload that read their change. It is not the hash `sovrium history` shows. A server of 0.52.0 or older does not write it.
- `phase`: `load` (the config), `preflight` (environment refusals, a change the live database would reject, or a database the checks cannot reach; always `kept`), or `boot`.
- `findings`: the shape of `sovrium validate --json`, never carrying the config's values, such as `{ "path": "pages[0].components[0]", "message": "Unknown property 'tag' on component type 'text'", "severity": "error" }`. A refused save keeps the server up, and `configHash` still names the running config.

## Constraints

- A clean stop deletes the file with the lock; to tell a stop from a crash, check whether `pid` is alive.
- An unwritable directory costs a log warning, never the server.

## Prove it live

Save a change under `--watch`: `seq` rises and `lastReload.summary` names what was added.
