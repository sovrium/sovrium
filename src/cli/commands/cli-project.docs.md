# Project Commands

> Scaffold a new project with `sovrium init`, from a blank starter or a template, with or without its demo data.

Use when the person asks: "create a new app", "start from the Airtable alternative template", "make me a CRM project", "start the template without the sample data".

## Operation

No operation ships for this: the person's AI runs:

```console
$ sovrium init 'my shop' --template airtable-alternative --name acme-crm
…
Next:
    cd 'my shop'
    sovrium dev
```

`Usage: sovrium init [dir] [options]`. Each command answers `--help` with its full option list. Building, validating and typing a project are in **Building a Static Site** and **Schema, Validate and Types**; starting from a tool's data in **Starting From a Tool You Use**.

Every scaffold writes a config, `AGENTS.md` (the brief every AI tool reads first), a `CLAUDE.md` that imports it, `PRODUCT.md` (what the app is for, and the template's own notes), the agent skills under `.claude/skills/` and `.agents/skills/` (see **Agent Skills**), `.mcp.json` running `sovrium mcp --project .`, `.env.example`, `.gitignore` and `public/`. `DESIGN.md` is not written: export it with `sovrium design-system --format design-md --output DESIGN.md` when a design agent needs it.

## Flags

- `--name` sets the app name, by default the directory name.
- `--template` takes a bundled template (see `sovrium templates`) or a GitHub repository as `owner/repo`, `gh:owner/repo` or `https://github.com/owner/repo`, with an optional `#ref`. A tool template is named `<tool>-alternative`; its former name (`airtable`) still scaffolds it, with a notice saying to pass the new name, until the next minor release (0.52). A tool template writes a "Coming from <tool>" section into `PRODUCT.md`.
- `--no-demo` leaves out exactly what the template's `template.yaml` declares as demo: its sample `seed/` data and demo-only files. The notes and `.env.example` follow. A template with no demo is scaffolded unchanged, and `init` says so. It needs `--template`.
- `--typescript` writes `app.ts` with `sovrium.d.ts` and `tsconfig.json`, instead of YAML.
- `--language <code>` (`en` or `fr`) writes the blank starter's description in that language and makes it the app's only language, so the engine's first home page reads in it. A template keeps its own words. Any other code is refused, naming the two.
- `--force` overwrites an existing config. Nothing else `init` finds is ever overwritten: an existing `AGENTS.md`, `CLAUDE.md`, `.mcp.json`, `PRODUCT.md`, `.gitignore`, `.env.example` or `public/` stays, and `init` prints what to add to each.
- `--git` lands a first commit: see **Versioning and Upgrading a Project**.

## Where it writes

- With no `[dir]`, `init` writes into the current folder. In your home folder it asks for a project name instead, and a script is refused with `sovrium init <name>`.
- `sovrium init my-app` makes a new folder from any folder; `sovrium init .` writes into the current folder on purpose, your home folder included.
- When it finishes, it prints the next steps: `cd` into the project, then `sovrium dev`. A project opened from a bundle or imported with `--from` names `sovrium start`, which reads the imported data.

## Constraints

- An unknown template name exits 1 and prints the list.
- An old `sovrium/<name>-template` repository address scaffolds the bundled template of that name, or the one it was renamed to, with no download, and says which `--template` to pass. A template name retired since 0.48 is an unknown name.
- A GitHub repository holding code (an `app.ts`, or an automation `code` step) is refused until you read it and rerun with `--allow-code`. From a document or a bundle, the code is named and the project created.
- `--typescript` with `--template` is refused: a template ships `app.yaml`, which would shadow `app.ts`. Scaffold the template, then convert its config by hand.
- From a repository, document or bundle, `PRODUCT.md` is drawn from what the config states as data, since the config is not run.
- Only `github.com` is supported for repositories.

## Prove it live

`cd` into the project and run `sovrium validate app.yaml`: it prints `Valid configuration: acme-crm`.
