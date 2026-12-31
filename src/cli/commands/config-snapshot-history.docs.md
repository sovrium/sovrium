# Config History and Reset

> Going back to an earlier version of an app does not require git. Every Sovrium server keeps its own history of the configs it applied, and `sovrium history` lists and restores them.

Use when the person asks: "undo my last change", "put the app back like it was yesterday", "I broke the app, go back", "start over from the template".

## Operation

No operation ships for this: the person's AI runs, in the project folder:

```console
$ sovrium history
$ sovrium history restore 3 app.yaml --dry-run
$ sovrium history restore 3 app.yaml
```

Every server records each config it applies, at boot and on every accepted reload. `sovrium history` lists one line per version, newest first: number, UTC date, config hash, origin (`boot`, `reload`, `before-write`, `before-restore`) and note. A version from an older Sovrium lists as `unknown`. `current` marks the version matching the project's files. `--json` prints one document; its limit is read from the shell's environment, not the server's.

Name a version by its list number, its config hash or a unique start of four characters or more, or its directory name. Numbers move as versions are added; hashes do not. To see what a version changes, see **Comparing Config Versions**.

## What a restore does

- It checks the version validates with your Sovrium, then writes back only the files that differ. A `--watch` server applies it on its own; another server applies it on `sovrium reload`.
- It first records every file it replaces and names the version that undoes it. That record ignores the history limit; if it cannot be written, nothing is restored.
- It puts back files, never values: what a change deleted from the records stays gone.
- The version you restore is never dropped to make room, and the command names each version it drops.

## Constraints on a restore

Nothing is written when:

- the version no longer validates;
- it was recorded from another root file than the one you name, or has no `app.ts`, `app.yaml`, `app.yml` or `app.json` at its top;
- it holds a link or anything but plain files;
- a file to write sits under a linked folder: the path is named; copy that file by hand, then restore again;
- there is no config file in the current directory and none is named.

During the write:

- One file cannot be written: the restore stops, lists what it wrote and what it did not, and names the version that puts the project back.
- A file mounted on its own is written in place; if the disk fills part way it can be cut short: restore the version the command named.
- A file another account owns is refused. Replaced files keep their permissions.
- A version restored into a folder other than its own project says so before writing.
- A `$ref` outside the version is left as it is, and the command says so.
- A file from a shared folder is never written: other apps may read it, so the restore names it and leaves it as it is.

## In the Sovrium app

- **History** goes back to before any change made in the app, files and values: **Going Back on a Change**.
- **Reset to the template** puts back every config file of the template the project started from, as `sovrium init --template <name> --force` does. A copy of what it replaces is kept in the history first. Data and files added since stay; the app no longer uses those files. A project not started from a template has nothing to reset to.
- The operator console restores nothing. It shows what each start ran in its Changelog.

## Prove it live

`sovrium history` marks the restored version `current`, and the app serves the old config after the reload.
