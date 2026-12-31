# Project Commands

> Scaffold a new project with `sovrium init`, from a blank starter or a template, with or without its demo data.

Use when the person asks: "create a new app", "start from the CRM template", "make me a CRM project", "start the template without the sample data".

## Operation

No operation ships for this: the person's AI runs:

```console
$ sovrium init 'my shop' --template crm --name acme-crm
…
Next:
    cd 'my shop'
    sovrium dev
```

`Usage: sovrium init [dir] [options]`. Each command answers `--help` with its full option list. Building, validating and typing a project are in **Building a Static Site** and **Schema, Validate and Types**; starting from a tool's data in **Starting From a Tool You Use**.

Every scaffold writes a config (`app.yaml` and a file for each part under `config/`, see **Multi-File Configs with $ref**), `AGENTS.md` (the brief every AI tool reads first), a `CLAUDE.md` that imports it, `PRODUCT.md` (what the app is for, and the template's own notes), the agent skills under `.claude/skills/` and `.agents/skills/` (see **Agent Skills**), `.mcp.json` running `sovrium mcp --project .`, `.env.example`, `.gitignore` and `public/`. `DESIGN.md` is not written: export it with `sovrium design-system --format design-md --output DESIGN.md` when a design agent needs it.

## Flags

- `--name` sets the app name, by default the directory name.
- `--template` takes a bundled template (see `sovrium templates`) or a GitHub repository as `owner/repo`, `gh:owner/repo` or `https://github.com/owner/repo`, with an optional `#ref`. A renamed template still opens by its former names (`airtable`, `baserow`) until the next minor release, with a notice saying to pass the new one. A template that takes in a tool's data writes a "Coming from <tool>" section into `PRODUCT.md`, one for each tool it takes data from. Given no name, it is refused and nothing is written.
- `--no-demo` leaves out exactly what the template's `template.yaml` declares as demo: its sample `seed/` data and demo-only files. The notes and `.env.example` follow. A template with no demo is scaffolded unchanged, and `init` says so. It needs `--template`.
- `--typescript` writes `app.ts` with `sovrium.d.ts` and `tsconfig.json`, instead of YAML.
- `--language <code>` (`en`, the default, or `fr`) writes the blank starter's description in that language and makes it the app's only language, so the engine's first home page reads in it. A template keeps its own words. Any other code is refused, naming the two.
- `--force` overwrites an existing config. From the blank starter or a bundled template, that is every config file it writes, a copy of those replaced kept first (**Config History and Reset**), refused when one is a link; otherwise the root file alone. Nothing else `init` finds is ever overwritten: records and files you added stay, and an existing `AGENTS.md`, `CLAUDE.md`, `.mcp.json`, `PRODUCT.md`, `.gitignore`, `.env.example` or `public/` stays, and `init` prints what to add to each.
- `--git` lands a first commit: see **Versioning and Upgrading a Project**.

## Where it writes

- With no `[dir]`, `init` writes into the current folder. In your home folder it asks for a project name instead, and a script is refused with `sovrium init <name>`.
- `sovrium init my-app` makes a new folder from any folder; `sovrium init .` writes into the current folder on purpose, your home folder included.
- When it finishes, it prints the next steps: `cd` into the project, then `sovrium dev`. A project opened from a bundle or imported with `--from` names `sovrium start`, which reads the imported data.

## Constraints

- From a GitHub repository or a bundle, an environment file (`.env`, or any name starting with `.env.` other than `.env.example`, `.env.sample` and `.env.template`) is never written, in any folder: the output names each one left out. Write your own `.env`; one already in the folder is kept, `--force` included.
- From a GitHub repository or a bundle, a `.sovrium` folder is never written: the output names it. Put example rows in `seed/` and load them with `sovrium seed`. In a folder `SOVRIUM_DATA_DIR` names inside the project, and at the place `DATABASE_URL` names there, only a server's own files are left out; everything else is written.
- From a GitHub repository or a bundle, a version control folder (`.git`, `.hg`) is never written, under any name or letter case its tool opens it by: the output names it. Start your own history with `--git` or `git init`.
- From a GitHub repository, links are left out and named; replace each with the file itself. A copy that cannot finish exits 1, names the file that stopped it, and leaves the files already written.
- The template's `.gitignore` is kept, with `.sovrium/`, `.env` and `.env.local` added when missing.
- An unknown template name exits 1 and prints the list.
- An old `sovrium/<name>-template` repository address scaffolds the bundled template of that name, or the one it was renamed to, with no download, and says which `--template` to pass. A template name retired since 0.48 is an unknown name.
- A GitHub repository holding code (an `app.ts`, or an automation `code` step) is refused until you read it and rerun with `--allow-code`. From a document or a bundle, the code is named and the project created.
- `--typescript` with `--template` is refused: a template ships `app.yaml`, which would shadow `app.ts`. Scaffold the template, then convert its config by hand.
- From a repository, document or bundle, `PRODUCT.md` is drawn from what the config states as data, since the config is not run.
- Only `github.com` is supported for repositories.

## A project someone else made

A project made from a source you do not control is that author's work. `sovrium init` and `sovrium restore` run nothing it holds while they create it, and never write its secrets, its server data or a version control folder. Everything else is written as its author made it, files that tell an editor or a tool what to run included. Read the project before you start it, install its dependencies, or open it in an editor or an AI coding tool.

## Prove it live

`cd` into the project and run `sovrium validate app.yaml`: it prints `Valid configuration: acme-crm`.
