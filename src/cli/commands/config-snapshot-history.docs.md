# Undo and Reset

> Going back to an earlier version of an app does not require git. Every Sovrium server keeps its own history of the configs it applied, and `sovrium history` lists, compares and restores them.

Every server records each config it applies, at boot and on every accepted reload. `sovrium history` lists, compares and restores those versions, with no git needed.

```bash
sovrium history
sovrium history diff 3
sovrium history restore 3 app.yaml --dry-run
```

## The history directory

Each version is a whole copy of the config, root file and every partial or module, in the data directory:

```text
.sovrium/history/
  2026-11-15T09-10-51-411Z-942914531bb5/
    app.yaml
    config/pages.yaml
  2026-11-15T09-10-51-411Z-942914531bb5.json
```

The file beside it records where the version came from and the note `sovrium reload --message` gave it.

- **The boot counts**, so after one change you already have the state to go back to.
- **Only configs that applied.** A refused save or reload records nothing.
- **No duplicates.** Restarting an unchanged config adds nothing.
- **Twenty are kept**, oldest dropped first. `SOVRIUM_CONFIG_HISTORY_LIMIT` sets it from `0` (records nothing, deletes nothing) to `500`. A config over 5 MiB is not recorded, and the server says so.

The `.env` file is never copied, and `$env.NAME` stays a reference. A value written directly in the config is kept in every version: keep secrets in `$env`, and protect the data directory like the project.

:::details What else to know about the history

- **The MCP write tool** records the state before its own edit, as `before-write`, so a project with nothing running still has history.
- **Recording never stops a server.** A history it cannot write costs one warning.
- **A `$ref` above the config's directory** is left out of the version.
- **Reading a TypeScript config's imports** runs any Bun macro it imports, as `sovrium start` does.
- **Disk use** is at most the limit times 5 MiB, plus restore records. Folders not named like a version are left alone, and a half-written version never shows.

:::

## Listing the versions

```bash
sovrium history
```

One line per version, newest first: number, UTC date, config hash, origin (`boot`, `reload`, `before-write`, `before-restore`) and note. A version from an older Sovrium lists as `unknown`. `current` marks the version matching your project's files. `--json` prints one document; its limit is read from your shell's environment, not the server's.

Name a version by its list number, its config hash or a unique start of four characters or more, or its directory name. Numbers move as versions are added; hashes do not.

## Comparing two versions

```bash
sovrium history diff 3        # version 3 against the newest
sovrium history diff 3 1
```

The diff prints one block per top-level key, `-` for the older and `+` for the newer. `--json` puts them under `from`, `to` and `lines`. Secrets are masked; a changed secret reads `~<path>: a secret value changed (not shown)`. To compare your working copy, use `git diff`.

A TypeScript config is compared file by file, as counts of lines removed and added, never the lines themselves.

## Restoring one

```bash
sovrium history restore 3 app.yaml --dry-run
sovrium history restore 3 app.yaml
```

The restore checks the version validates with your Sovrium, then writes back only the files that differ. A `--watch` server applies it on its own; another server applies it on `sovrium reload`.

It first records every file it replaces and names the version that undoes it. That record ignores the history limit; if it cannot be written, nothing is restored. The version you restore is never dropped to make room, and the command names each version it drops.

:::details When a restore refuses or stops

Nothing is written when:

- **the version no longer validates**;
- **it was recorded from another root file** than the one you name, or has no `app.ts`, `app.yaml`, `app.yml` or `app.json` at its top;
- **it holds a link** or anything but plain files;
- **a file to write sits under a linked folder**. The path is named; copy that file by hand, then restore again;
- **there is no config file** in the current directory and none is named.

During the write:

- **One file cannot be written.** The restore stops, lists what it wrote and what it did not, and names the version that puts the project back.
- **A file mounted on its own** is written in place. If the disk fills part way, it can be cut short: restore the version the command named.
- **A file another account owns** is refused. Replaced files keep their permissions.
- **Another project folder.** A version restored into a folder other than its own says so before writing.
- **A `$ref` outside the version** is left as it is, and the command says so.

:::

## In the Sovrium app

The desktop app turns the history into one button. **Go back one version** restores the previous snapshot, with its timestamp shown, and the app reloads. With only one snapshot, the app says there is nothing to go back to.

**Reset to the template** replaces your config file with a fresh copy of the template the project started from. Your data and other files are untouched, but every change to the config is lost. A project not started from a template has nothing to reset to.

The operator console restores nothing. It shows what each start ran in its Changelog.
