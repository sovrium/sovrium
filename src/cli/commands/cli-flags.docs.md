# Global Flags & Exit Codes

> The flags every command takes, the flags of the server and admin commands, how an unknown flag is rejected, and what the two exit codes mean.

Use when the person asks: "which version do I have?", "the command says unknown flag", "how do I know the command failed in my script?", "what does exit code 1 mean?".

## Operation

No operation ships for this: the person's AI runs the command. Flags may appear anywhere in the command line; these two are the same:

```console
$ sovrium --watch start app.yaml
$ sovrium start app.yaml --watch
```

`sovrium <command> --help` prints one command's options, variables and examples. The flags of each family have their own article: **Flags: Projects, Data and Migrations**, **Flags: Design System**, **Flags: Design System Import**, **Flags: Import, Docs and Changelog**, and **Static Assets** for `--publicDir`.

## Flags of every command

- `--version`, `-v`: print the version and exit. Always wins, wherever it appears.
- `--help`, `-h`: print help and exit. With a command in front, prints that command's.
- `sovrium version` and `sovrium help` are the bare-word spellings of the two.
- A command reads its config as a positional argument: `sovrium admin create me@example.com app.yaml`. Only `design-system import`, `import` and `render`, whose positional argument is something else, take `--config <file>`.

## Server and admin flags

- `--watch`, `-w` (`start`): watch the configuration and hot-reload on change.
- `--message <text>` (`reload`): operator note recorded against the new configuration version.
- `--password <value>` (`admin create`): admin password. Omit it to be prompted, which requires a TTY.
- `--password-stdin` (`admin create`): read the admin password from standard input, one trailing newline dropped. Keeps it out of the process list, where `--password` is visible.
- `--project <dir>` (`mcp`): directory to read the config from. Beats `SOVRIUM_PROJECT_DIR`.
- `--json` (`validate`, `design-system import`, `import`): report the verdict as one JSON document on stdout. Exit codes stand. On `design-system import --pages`, it also gives one verdict per board.

## Constraints

- A flag that takes a value reads it after a space or an equals sign: `--template inventory` and `--template=inventory` are the same. A repeatable flag may mix the two.
- A flag whose value is optional (`--prototype`) reads the next word as that value, unless it is a flag or a config path: `--prototype app.yaml` is the flag alone, then the config.
- `--check`, `--dry-run`, `--help` and `--version` count in any spelling and their value is not read: `--dry-run=false` is still a dry run. To act, leave the flag out.
- `--force`, `--write`, `--apply`, `--yes`, `--allow-destructive` and `--insecure-skip-checksum` count only when bare: `--force=true` does not force. Write `--force`.
- Any `-`-prefixed token a command does not take stops the command and is named by its name alone: `--tabel=contacts` prints `Error: Unknown flag "--tabel".` After a single dash, only the first letter is named: `-tcontacts` prints `Unknown flag "-t…".`
- Exit `0` is success. Exit `1` is every failure: an invalid config, a missing file, an unknown command or flag, a refused action. The message tells them apart: `sovrium validate app.yaml || exit 1`.
- An `Unexpected failure — Sovrium changed nothing.` banner means Sovrium did not anticipate the failure and wrote nothing. Report it with the message, using the link it prints.

## Prove it live

`sovrium --version` prints the version; `sovrium start app.yaml --wtach` prints `Error: Unknown flag "--wtach"` and `echo $?` prints `1`.
