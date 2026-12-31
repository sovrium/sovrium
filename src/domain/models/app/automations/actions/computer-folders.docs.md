# Computer Folders

> Let an automation reach a folder on the person's computer: name it in the config, bind the name to a real folder, and know what stays private.

Use when the person asks: "let the app use my Bank folder", "the automation says the folder is not bound", "my drive was unplugged and the export failed", "does the app keep my files when I delete my account?".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: list-statements
    trigger: { type: manual, requiredRole: admin }
    actions:
      - name: statements
        type: computer
        operator: list # output { entries, total, more }
        props: { folder: bank-statements, path: '2026' } # a name, never where it is
```

Bind `bank-statements` in the desktop app, under Folders, which lists every name the config uses. On a server, set `SOVRIUM_COMPUTER_FOLDER_BANK_STATEMENTS=/srv/files/bank` (the name upper-cased, `_` for `-`); the desktop app ignores these variables.

## Constraints

- A folder name is lower-case letters, digits and `-` (`quotes`, `bank-statements`).
- `folder_not_bound`: nobody bound the name; grant it, or set its variable. `folder_unavailable`: the folder is gone now; plug its drive in, or bind it again.
- A grant of the whole disk, the home folder, a system folder or the app's own folders is dropped with a warning. A variable that is relative, the whole disk, or holds or sits inside the app's data folder refuses the boot.
- A `path` is relative to its folder: no leading `/` or `\`, no drive letter, no `..`, no empty segment, no control character. Checked when the step runs.
- Nothing is followed out of a folder: a link leading outside fails `path_refused`; a link, a pipe or a socket is never read, written or copied.
- A file in a person's folder stays theirs: the app's export and erasure never touch it.
- Run history names its folder and path and is kept `SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS` days (90 unset). A person's erasure empties the runs that name her: their steps and timings stay, their values go (which ones: **What Erasure Removes**). A run started by hand or by a folder trigger names no one, so only that retention removes it.
- A failure message starts with its code and never shows where the folder is on the machine.

## Prove it live

With Bank statements granted, run it from the console: `statements` lists the 2026 files with their `total`. Unbind the folder and run it again: the step fails `folder_not_bound`.
