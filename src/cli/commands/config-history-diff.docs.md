# Comparing Config Versions

> See what changed between two versions of an app's config with `sovrium history diff`, and what the config history keeps on disk.

Use when the person asks: "what did I change since yesterday?", "what was different before it broke?", "how many old versions are kept?", "where is the history stored?".

## Operation

No operation ships for this: the person's AI runs, in the project folder:

```console
$ sovrium history diff 3        # version 3 against the newest
$ sovrium history diff 3 1
```

Versions are named as `sovrium history` lists them (see **Config History and Reset**). The diff prints one block per top-level key, `-` for the older and `+` for the newer. `--json` puts them under `from`, `to` and `lines`. To compare the working copy, use `git diff`.

- Secrets are masked; a changed secret reads `~<path>: a secret value changed (not shown)`.
- A TypeScript config is compared file by file, as counts of lines removed and added, never the lines themselves.

## What is recorded

Each version is a whole copy of the config, root file and every partial or module, in the data directory:

```text
.sovrium/history/
  2026-11-15T09-10-51-411Z-942914531bb5/
    app.yaml
    config/pages.yaml
  2026-11-15T09-10-51-411Z-942914531bb5.json
```

The file beside it records where the version came from and the note `sovrium reload --message` gave it.

- The boot counts, so after one change there is already a state to go back to.
- Only configs that applied: a refused save or reload records nothing.
- No duplicates: restarting an unchanged config adds nothing.
- The MCP write tool records the state before its own edit, as `before-write`, so a project with nothing running still has history.

## Constraints

- Twenty are kept, oldest dropped first. `SOVRIUM_CONFIG_HISTORY_LIMIT` sets it from `0` (records nothing, deletes nothing) to `500`.
- A config over 5 MiB is not recorded, and the server says so. Disk use is at most the limit times 5 MiB, plus restore records.
- The `.env` file is never copied, and `$env.NAME` stays a reference. A value written directly in the config is kept in every version: keep secrets in `$env`, and protect the data directory like the project.
- A `$ref` above the config's directory is left out of the version, unless it lands in a folder listed under `sharedFolders`. That file is kept under `shared/<folder name>/`, and diff masks its secrets like the app's own.
- Reading a TypeScript config's imports runs any Bun macro it imports, as `sovrium start` does.
- Recording never stops a server: a history it cannot write costs one warning.
- Folders not named like a version are left alone, and a half-written version never shows.

## Prove it live

After a save, `sovrium history` lists a new `reload` line and `sovrium history diff 2` prints the key you changed.
