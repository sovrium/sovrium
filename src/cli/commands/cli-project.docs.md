# Project Commands

> Scaffold a project, build it to static files, print its schema, check a config before you ship it, and write the types for a TypeScript config.

Five commands work on a project rather than a running server. Each answers `--help` with its full option list.

```bash
sovrium init ./my-app --template airtable
sovrium validate app.yaml
sovrium build app.yaml
```

To move a whole install, see **Back Up and Restore**. To rebuild the AI index, see **Rebuilding the AI Knowledge Index**.

## `sovrium init`

```text
Usage: sovrium init [dir] [options]
```

```bash
sovrium init ./my-app                          # blank starter
sovrium init ./my-app --template airtable --name acme-crm
sovrium init ./my-app --template airtable
sovrium init ./my-app --typescript
```

Every scaffold writes a config, a `CLAUDE.md` for the template's domain, the agent skills under `.claude/skills/` (see **Agent Skills**), `.env.example`, `.gitignore`, `public/`, and the design-agent records `PRODUCT.md` and `DESIGN.md` with `.impeccable/design.json` (see **DESIGN.md for Design Agents**).

- **`--name`** sets the app name, by default the directory name.
- **`--template`** takes a bundled template (see `sovrium templates`) or a GitHub repository as `owner/repo`, `gh:owner/repo` or `https://github.com/owner/repo`, with an optional `#ref`. An old `sovrium/<name>-template` address scaffolds the bundled template of that name, with no download. A template named after a tool includes a "Coming from <tool>" section in its `CLAUDE.md`.
- **`--typescript`** writes `app.ts` with `sovrium.d.ts` and `tsconfig.json`, instead of YAML.
- **`--force`** overwrites an existing config. Nothing else `init` finds is ever overwritten: an existing `.gitignore`, `.env.example`, `public/`, `PRODUCT.md` or `DESIGN.md` stays, and nothing is written beside an existing `DESIGN.md`.

With no `[dir]`, `init` writes into the current folder. In your home folder it asks for a project name instead, and a script is refused with `sovrium init <name>`. Run `sovrium init .` to write into the current folder on purpose.

```bash
sovrium init my-app   # a new folder, from any folder
sovrium init .        # the current folder, your home folder included
```

When it finishes, `init` prints the next steps: `cd` into the project, then `sovrium dev`. A project opened from a bundle or imported with `--from` names `sovrium start`, which reads the imported data.

```text
$ sovrium init 'my shop'
…
Next:
    cd 'my shop'
    sovrium dev
```

Before importing users or collaborators into a new project, add an `auth` block, such as `auth: { strategies: [{ type: emailAndPassword }] }`. Without it, collaborators are kept as plain email addresses.

:::details When `init` refuses, or warns

- **An unknown template name** exits 1 and prints the list.
- **A retired template name** still scaffolds its successor for one minor version, with a notice. A retired template repository that no longer exists is refused with a hint naming its replacement.
- **A GitHub repository holding code** (an `app.ts`, or an automation `code` step) is refused until you read it and rerun with `--allow-code`. From a document or a bundle, the code is named and the project created.
- **`--typescript` with `--template`.** A template ships `app.yaml`, which would shadow `app.ts`. Scaffold the template, then convert its config by hand.
- **From a repository, document or bundle**, only `PRODUCT.md` is written, since the config is not run. `init` prints the command for the rest.
- **Only `github.com`** is supported for repositories.

:::

### Without the demo data

```bash
sovrium init ./my-app --template airtable --no-demo
```

`--no-demo` leaves out exactly what the template's `template.yaml` declares as demo: its sample `seed/` data and demo-only files. `CLAUDE.md` and `.env.example` follow. A template with no demo is scaffolded unchanged, and `init` says so. `--no-demo` needs `--template`.

### From a tool you use today

```bash
AIRTABLE_TOKEN=pat… sovrium init ./my-app --from airtable:appX9kQ2vLmN7   # an Airtable base
TYPEFORM_TOKEN=… sovrium init ./my-app --from typeform:abc123XY          # a Typeform form and its responses
```

`--from <tool>:<source>` picks the template built for that tool, scaffolds it without demo, fetches your data read-only, and imports it, adding a page per table for a tables app. The token comes from the same variable as `sovrium import fetch` (`--token-env <VAR>` names another). The snapshot stays in `.sovrium/import/<tool>/`.

For data you export as a file, scaffold with `--template` and run `sovrium import <file>` (see **Migrating From Another Tool**).

:::details When `--from` refuses or stops

- **An unknown tool, an unset token variable, or no template for that tool.** Exit 1, no directory left.
- **Combined with** `--template`, `--from-url`, `--from-bundle`, `--typescript` or `--no-demo`.
- **The fetch or import fails** after the template is written. The project is kept, `init` exits 1, and prints the two commands to finish from inside it:

  ```bash
  sovrium import fetch airtable:appX9kQ2vLmN7 --out .sovrium/import/airtable
  sovrium import .sovrium/import/airtable --write --apply --pages
  ```

:::

`--from-url <url>` forks one published config: see **Forking a Published Config**. `--from-bundle <source>` opens a `sovrium bundle` archive: see **Opening a Bundle**.

### `--git`: start the project under version control

```bash
sovrium init ./my-app --template airtable --git
```

```console
$ git -C ./my-app log --format='%an <%ae>%n%s' -1
Sovrium <local@sovrium>
Initial commit from sovrium init
```

It runs `git init` and lands one commit as `Sovrium <local@sovrium>`, so it works where git has no identity configured. The scaffolded `.gitignore` keeps the data directory and `.env` out. Without git, the scaffold still succeeds:

```console
git is not installed, so --git was skipped — the project itself was created.
Install git and run 'git init' in the project directory to version it.
```

## `sovrium build`

```text
Usage: sovrium build [config] [options]
```

```bash
sovrium build app.yaml

SOVRIUM_DEPLOYMENT=github-pages sovrium build app.yaml

SOVRIUM_OUTPUT_DIR=./out \
  SOVRIUM_BASE_URL=https://example.com \
  SOVRIUM_GENERATE_SITEMAP=true \
  SOVRIUM_GENERATE_ROBOTS=true \
  sovrium build app.yaml
```

It writes a static site for any static host, to `SOVRIUM_OUTPUT_DIR` or `dist/` beside the config. Options are `SOVRIUM_` environment variables. Every script a page loads, and the interactive components it uses, are written beside the pages; development tooling is not.

It also writes the stylesheet to `output.css` in the data directory (or `SOVRIUM_CSS_FILE`), stamped with the engine version and design, so a production `sovrium start` serves it instead of compiling. A file stamped for another version or design is ignored with a warning.

- **Sitemap.** With `SOVRIUM_GENERATE_SITEMAP=true`, the build reads `DATABASE_URL` for each collection's public records, lists them as the server's `/sitemap.xml` does, and writes each record's page (`blog/pricing-change.html`). Past 5 000 addresses it splits into `sitemap-1.xml`… with an index. The listing rules are in **SEO & Crawlers**.
- **Languages.** An app with `languages` is written one directory per language: `/about` becomes `en/about.html` and `fr/about.html`; `/fr/pricing` only `fr/pricing.html`; `{ en: /manifesto, fr: /manifeste }` becomes `en/manifesto.html` and `fr/manifeste.html`. `SOVRIUM_LANGUAGES` can name fewer. The root `index.html` is the default language's home.
- **Absolute addresses** start with `SOVRIUM_BASE_URL`, then `SOVRIUM_BASE_PATH` if set: `https://acme.example` with `/docs` gives `https://acme.example/docs/…`, never the path twice.

:::details An app with one language

- The sitemap lists each page once, at its unprefixed address. The build writes the page there and under its `/{lang}` alias.

:::

## `sovrium schema`

```bash
sovrium schema
sovrium schema --output app.schema.json
```

It prints the self-contained JSON Schema (Draft 2020-12) of the app config. With `--output <dir>/<name>.json` it also writes `<name>.index.json` and one schema per top-level key under `<name>/`, sharing `<name>/_defs.json`. Point a one-section partial such as `tables.yaml` at its key's file.

## `sovrium validate`

```text
Usage: sovrium validate <config>
```

It decodes a `.json`, `.yaml`, `.yml` or `.ts` config, `$ref` files included, with the same decoder the server runs at boot. It prints `Valid configuration: <name>` and exits 0, or a tree of errors and exits 1.

## `sovrium types`

```bash
sovrium types
sovrium types --output ./config
```

It writes the TypeScript authoring surface, so `app.ts` needs no `package.json` or install. `sovrium.d.ts` is rewritten every run, so re-run it after upgrading. `tsconfig.json` is written only when absent; keep `sovrium.d.ts` in its program. Import types only:

```ts
import type { AppConfig } from 'sovrium'

export default { name: 'my-app' } satisfies AppConfig
```
