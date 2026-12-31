# Flags: Projects, Data and Migrations

> The flags of `sovrium init`, `restore`, `seed` and `migrate`, each with what it does.

Use when the person asks: "which options does init take?", "restore into another folder", "open a bundle with its demo data", "what does --allow-destructive do?".

## Operation

No operation ships for this: the person's AI runs the command with its flags, and `sovrium <command> --help` prints the full list:

```console
$ sovrium init ./my-app --template crm --name acme-crm --git
$ sovrium migrate app.yaml --check
```

## `init`

- `--template <name>`: bundled template name, or a GitHub repo as `owner/repo[#ref]`.
- `--allow-code` (`init --template owner/repo`): create a project from a GitHub template that contains code (an `app.ts`, or an automation `code` step), after you have read it. Without it, such a template is refused and nothing is written.
- `--name <name>`: app name written into the scaffolded config.
- `--language <code>`: write a blank app's own text in `en` or `fr`, declared as its language.
- `--typescript`: scaffold a typed `app.ts`. Refuses `--template`.
- `--git`: initialise a git repository and land the scaffold as one commit.
- `--from-url <url>`: fork one published YAML or JSON config over HTTPS; the format comes from the URL's path, else its `Content-Type`.
- `--from-bundle <source>`: open an archive written by `sovrium bundle` (an `https:` link, a `file:` URL or a path) as a new project.
- `--inspect` (`init --from-bundle`): check the bundle, print it as one JSON object and write no project.
- `--expect-sha256 <hex>` (`init --from-bundle`): refuse an archive whose sha256 is not this one.
- `--with-demo-data` (`init --from-bundle`): create the admin `admin@localhost.sovrium`, print its random password once as JSON, and load `seed/`. Refused when the data directory already holds a database.
- Refused, with nothing written: `--template`, `--from`, `--from-url`, `--from-bundle` or `--expect-sha256` with no value, often a variable that was not set. Give the value, or leave the flag out.

## `restore`, `seed` and `backup`

- `--force` (`init`, `restore`, `design-system`): overwrite the existing config files; `restore` replaces the data directory; `design-system` writes a bundle into a non-empty directory.
- `--data-dir <dir>` (`restore`): data directory to restore into. Beats `SOVRIUM_DATA_DIR`.
- `--output <path>` (`schema`, `types`, `docs`, `design-system`, `changelog`, `backup`): where to write: a directory for `types` and `design-system --format bundle`, a file for the rest.
- `--dir <path>` (`seed`): seed-file directory.
- `--mode <mode>` (`seed`): `if-empty`, `upsert` or `replace`.
- `--table <name>` (`seed`): restrict to one table. Repeatable.
- `--report <file>` (`import`, `seed`): save the JSON report to a file.

## `migrate`

- `--dry-run` (`seed`, `migrate`, `design-system import`, `import`): report the plan and write nothing. Counts with any value: `--dry-run=false` is a dry run too.
- `--check`: report whether the upgrade is safe to attempt, and write nothing. Counts with any value, like `--dry-run`.
- `--allow-destructive`: apply a plan that drops a table still holding rows. One-shot; the boot always refuses.
- `--encrypt-fields`: encrypt the plain-text values of every write-only field declaring `encrypted`, in batches. Skips a value already encrypted; stops on one it cannot read, naming the record. Writes no schema.
- `--decrypt-fields`: decrypt the values of every write-only field no longer declaring `encrypted` back to plain text. Writes no schema.

## Prove it live

`sovrium init --help` lists each `init` flag above; an unknown one prints `Error: Unknown flag` and exits 1.
