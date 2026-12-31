# Starting From a Tool You Use

> Create a project from the data of a tool the person uses today with `sovrium init --from`, which picks that tool's template, or the one you name, and imports the data read-only.

Use when the person asks: "move my Airtable base into Sovrium", "start from my Typeform form and its answers", "rebuild what I have in Airtable", "import my base into a new app".

## Operation

No operation ships for this: the person's AI runs, with the tool's token in the environment:

```console
$ AIRTABLE_TOKEN=pat… sovrium init ./my-app --from airtable:appX9kQ2vLmN7
$ TYPEFORM_TOKEN=… sovrium init ./my-app --from typeform:abc123XY
```

`--from <tool>:<source>` picks the template built for that tool, scaffolds it without demo, fetches the data read-only, and imports it, adding a page per table for a tables app. A template that ships an `import.yaml` receives the data in its own tables; a table it has no place for gets a page of its own. `--template <name>` lands the data in another template instead, where each table you bring from a tables tool gets a page; `sovrium templates` lists the names:

```console
$ AIRTABLE_TOKEN=pat… sovrium init ./my-stock --from airtable:appX9kQ2vLmN7 --template inventory
```

- The token comes from the same variable as `sovrium import fetch`; `--token-env <VAR>` names another.
- The snapshot stays in `.sovrium/import/<tool>/`.
- For data exported as a file, scaffold with `--template` and run `sovrium import <file>` (see **Migrating From Another Tool**).
- `--from-url <url>` forks one published config: see **Forking a Published Config**. `--from-bundle <source>` opens a `sovrium bundle` archive: see **Opening a Bundle**.

## Constraints

- Before importing users or collaborators into a new project, add an `auth` block, such as `auth: { strategies: [{ type: emailAndPassword }] }`. Without it, collaborators are kept as plain email addresses.
- `--from` with no source: `--from was given no source`, with the sources it takes. Nothing is written.
- An unknown tool, an unset token variable, or no template for that tool: exit 1, no directory left.
- Refused combined with `--from-url`, `--from-bundle`, `--typescript` or `--no-demo`.
- Refused before any request: a `--template` with no place for the data. Tables go into any template except the automation ones and `hello-world`; forms go into a form template; automations go into an automation template. The refusal lists the names that fit.
- Refused beside `--from`: a GitHub repository as `--template`. Name a bundled template.
- The fetch or import fails after the template is written: the project is kept, `init` exits 1, and prints the two commands to finish from inside it. When a table name was already taken, the second one carries a `--prefix`; run it as printed:

```console
$ sovrium import fetch airtable:appX9kQ2vLmN7 --out .sovrium/import/airtable
$ sovrium import .sovrium/import/airtable --write --apply --pages
```

## Prove it live

`init` prints the next steps naming `sovrium start`; after it, the app lists one page per imported table with the base's records. The first line of the import report names the template the data landed in.
