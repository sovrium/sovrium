# `sovrium bundle` — One Verified Archive to Deploy an App

> **Feature Area**: CLI - Operations
> **Command**: `sovrium bundle [config] [--output <file>]`
> **Source**: `src/cli/commands/bundle.ts`, use case `src/application/use-cases/server/bundle-programs.ts`, archive check `src/application/use-cases/server/bundle-verification.ts`, config graph `src/application/use-cases/server/config-tree-entries.ts`
> **Manifest schema**: `src/application/use-cases/server/bundle-manifest.ts`
> **E2E Specs**: `specs/cli/commands/bundle.spec.ts`
> **Decision**: DEC-333
> **Status**: `[x]` Complete

---

## US-CLI-COMMANDS-BUNDLE: Package an app into one archive a host can verify before deploying it

**As a** developer deploying a Sovrium app to a host I do not run myself,
**I want to** run `sovrium bundle` and get one archive holding my config already resolved and validated, my static files and my seed data, each entry checksummed,
**so that** the host deploys exactly what my engine accepted — without running my TypeScript, chasing my `$ref` files, or receiving my `.env`.

### Behavior

`sovrium bundle` reads and validates the config exactly as `sovrium validate` does. A config that does not validate prints the same report, exits `1` and writes nothing.

It then writes ONE gzipped tar. Without `--output` it lands in the current directory as `sovrium-bundle-<slug>-<YYYYMMDD>-<HHMMSS>.tar.gz` — the same shape as `sovrium backup`'s default name.

| Entry                                                                               | Holds                                                                                                                                                                      |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `manifest.json`                                                                     | `format: sovrium-bundle`, `formatVersion: 1`, `engine.minVersion` (the running version), `app.{name, slug}`, `configHash`, `createdAt`, `entries[]`                        |
| `project/app.json`                                                                  | The config RESOLVED (every `$ref` inlined, a TypeScript config evaluated) and VALIDATED, written as JSON — the source document, no defaults added                          |
| `public/…`                                                                          | The static directory `sovrium start` would serve: `./public` beside the config, or `SOVRIUM_PUBLIC_DIR`; none with `SOVRIUM_PUBLIC_DIR=none`                               |
| `seed/…`                                                                            | The `seed/<table>.yaml` files beside the config, when present                                                                                                              |
| `project/CLAUDE.md`, `project/PROMPT.md`, `project/AGENTS.md`, `project/PRODUCT.md` | The project's notes beside the config, when present, so `init --from-bundle` lands them at the root of the imported project (`AGENTS.md` and `PRODUCT.md`: CLI-BUNDLE-034) |

- **`$env.NAME` references stay references.** No environment value is ever substituted into `project/app.json`, and `.env` is never included. An environment file under `public/` or `seed/`, in any folder and any letter case, is left out and named in the output, and so is a `.sovrium`, a `.git` or a `.hg` folder there; `.env.example`, `.env.sample` and `.env.template` travel. An environment file declared under `assets` is refused by name (DEC-2061 Amendment 1).
- **`configHash`** is the lowercase hex sha256 of `project/app.json`, equal to that entry's own `sha256`.
- **`app.slug`** is the name made URL-safe: lowercase, a scope's `@` dropped and its `/` written `-` (`@atelier/crm` → `atelier-crm`).
- **A `$ref` outside the config's directory is refused**, named, and nothing is written — a bundle never carries a file from beyond the project.
- **`signature`** is reserved in the manifest schema (`{keyId, algorithm: 'ed25519', value}`) and not written.
- **`containsDemoData`** (optional) is `true` when the archive carries `seed/`, so `init --from-bundle --inspect` can say so without unpacking anything. The desktop app reads it and says nothing of it: an app it opens from a link loads no sample (`US-DESKTOP-START-PROJECT-005`). It is absent otherwise. It is an optional field by the manifest's own rule, so `formatVersion` stays `1` and an older reader ignores it, exactly as the `project/CLAUDE.md` and `project/PROMPT.md` entries fit the `project/<path>` entry pattern (ADR-036 A1).
- **Publisher signature.** A bundle meant to be opened by `sovrium init --from-bundle` is signed by its publisher's pipeline, not by `sovrium bundle`: the detached signature over the exact bytes of `manifest.json` travels as the root entry `manifest.sig`, outside the manifest's own entry list. See [init.md](./init.md).

- **An extracted bundle serves its own `public/`.** A host unpacks the archive into one directory and starts `<root>/project/app.json`. `sovrium start` recognises that layout — the config at `project/app.json` with the bundle's `manifest.json` one level up — and serves `<root>/public/` by default, where a plain project serves the `public/` beside its config. An explicit `SOVRIUM_PUBLIC_DIR` (or `--publicDir`) wins, and `SOVRIUM_PUBLIC_DIR=none` serves nothing.

On success the command prints `Bundle written to <path> (<n> files, <size>).` — the same voice as `sovrium backup`.

### Acceptance Criteria

| Spec ID                 | Criterion                                                                                                                                                                                                                                         | Status |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-BUNDLE-001          | `sovrium bundle` writes one archive holding the resolved config as JSON, the public files and the seed files, each listed in `manifest.json` with its sha256; no `.env`, no secret value                                                          | ✅     |
| CLI-BUNDLE-002          | A TypeScript config is evaluated and bundled as JSON, never as TypeScript                                                                                                                                                                         | ✅     |
| CLI-BUNDLE-003          | An invalid config is refused with the `validate` report and exit code 1, and nothing is written                                                                                                                                                   | ✅     |
| CLI-BUNDLE-004          | A `$ref` target outside the config directory and every folder the config lists under `sharedFolders` is refused and named, and nothing is written                                                                                                 | ✅     |
| CLI-BUNDLE-005          | Without `--output` the archive lands in the current directory as `sovrium-bundle-<slug>-<YYYYMMDD>-<HHMMSS>.tar.gz`                                                                                                                               | ✅     |
| CLI-BUNDLE-006          | The static files follow `SOVRIUM_PUBLIC_DIR`: another directory is bundled as `public/`, and `none` leaves them out                                                                                                                               | ✅     |
| CLI-BUNDLE-007          | Starting the config of an extracted bundle (`<root>/project/app.json` beside `<root>/manifest.json`) serves the files of `<root>/public/` by default, byte for byte                                                                               | ✅     |
| CLI-BUNDLE-008          | An explicit `SOVRIUM_PUBLIC_DIR` still wins over an extracted bundle's `public/`: another directory is served instead, and `none` serves no static file                                                                                           | ✅     |
| CLI-BUNDLE-REGRESSION   | A developer bundles an app, and every refusal holds                                                                                                                                                                                               | ✅     |
| CLI-BUNDLE-009          | The files declared under `assets` travel as `project/<path>`, each listed in `manifest.json` with its size and sha256                                                                                                                             | ✅     |
| CLI-BUNDLE-010          | The config of an extracted bundle that declares assets validates and boots, its assets found beside `project/app.json`                                                                                                                            | ✅     |
| CLI-BUNDLE-011          | A declared asset whose file is missing is refused by name, and nothing is written                                                                                                                                                                 | ✅     |
| CLI-BUNDLE-REGRESSION-2 | A developer bundles an app with private assets, and the unpacked bundle boots with them                                                                                                                                                           | ✅     |
| CLI-BUNDLE-012          | The markdown files a `contentDir` page matches travel as `project/<directory>/<file>`, each listed in `manifest.json` with its sha256, also when the page comes through a `$ref`                                                                  | ✅     |
| CLI-BUNDLE-013          | A `contentDir` page started from an extracted bundle renders the article it renders from source                                                                                                                                                   | ✅     |
| CLI-BUNDLE-014          | The file a `markdown.file` page names travels as `project/<file>`, listed in `manifest.json` with its sha256                                                                                                                                      | ✅     |
| CLI-BUNDLE-015          | An `rss` page reading `markdown.file`, started from an extracted bundle, serves the `/feed.xml` it serves from source                                                                                                                             | ✅     |
| CLI-BUNDLE-016          | Only the files a `contentDir` `include` matches are packed, and a nested file keeps its path relative to the directory                                                                                                                            | ✅     |
| CLI-BUNDLE-017          | A page that reads a file outside the config directory (an absolute or `../` `contentDir.directory`, or a `../` `markdown.file`) is refused by name, and nothing is written                                                                        | ✅     |
| CLI-BUNDLE-018          | A `contentDir` directory that does not exist yet is accepted, as `sovrium start` accepts it, and carries no file                                                                                                                                  | ✅     |
| CLI-BUNDLE-019          | A file read by two pages, or also declared under `assets`, travels as a single entry                                                                                                                                                              | ✅     |
| CLI-BUNDLE-020          | A page file that would land on `project/app.json`, compared case-blind, is refused by name, and nothing is written                                                                                                                                | ✅     |
| CLI-BUNDLE-021          | The markdown file a page names with `source.file` (a `.md` file, in any case) travels as `project/<file>`, listed in `manifest.json` with its sha256; a `source.file` of another extension is not carried                                         | ✅     |
| CLI-BUNDLE-022          | A page reading markdown through `source.file`, started from an extracted bundle, renders the article it renders from source                                                                                                                       | ✅     |
| CLI-BUNDLE-023          | A markdown `source.file` that is absolute or outside the config directory is refused by name, and nothing is written; a `source.file` inside the app that is not markdown is neither carried nor refused                                          | ✅     |
| CLI-BUNDLE-024          | A `source.file` also read by another page, through `source.file`, `markdown.file` or `contentDir`, or declared under `assets`, travels as a single entry                                                                                          | ✅     |
| CLI-BUNDLE-025          | A `contentDir` page with `include` started from an extracted bundle shows the sidebar it shows from source                                                                                                                                        | ✅     |
| CLI-BUNDLE-026          | A page whose `markdown.file` names a file that does not exist is warned about by page and path, the archive is still written without it, and the bundle exits 0; a file that exists, or a `contentDir` directory with no files, prints no warning | ✅     |
| CLI-BUNDLE-027          | A `CLAUDE.md` and a `PROMPT.md` beside the config travel as `project/CLAUDE.md` and `project/PROMPT.md`, each listed in `manifest.json` with its size and sha256, and a project without them carries neither                                      | ✅     |
| CLI-BUNDLE-028          | `manifest.json` carries `containsDemoData: true` when the archive carries `seed/` and no `containsDemoData: true` otherwise, with `formatVersion` still `1`                                                                                       | ✅     |
| CLI-BUNDLE-029          | A `contentDir` page whose directory does not exist is warned about by page index and directory, the archive is still written, and the bundle exits 0                                                                                              | ✅     |
| CLI-BUNDLE-030          | A bundle of an app that lists a shared folder inlines the shared config into `project/app.json`, carries no `sharedFolders` and no shared config file, keeps `formatVersion` 1, and two bundles hold the same config hash                         | ✅     |
| CLI-BUNDLE-031          | A listed folder's public files travel under `public/`, the app's own file winning, and the unpacked bundle serves them and renders the shared template with no shared folder present                                                              | ✅     |
| CLI-BUNDLE-032          | A `$ref` outside the app and every listed folder is refused by `bundle`, named, and nothing is written                                                                                                                                            | ✅     |
| CLI-BUNDLE-033          | A page defined in a shared file reads its `markdown.file` from the app's folder, and a `markdown.file` pointing into a listed folder is refused by name                                                                                           | ✅     |
| CLI-BUNDLE-034          | An `AGENTS.md` and a `PRODUCT.md` beside the config travel as `project/AGENTS.md` and `project/PRODUCT.md` beside `project/CLAUDE.md`, each listed in `manifest.json` with its size and sha256, and a project without them carries none           | ✅     |
| CLI-BUNDLE-035          | The environment files under `public/` and `seed/` are left out of the archive and named, in any folder and letter case, while an example and every other file travel                                                                              | ✅     |
| CLI-BUNDLE-036          | A version control folder under `public/` is left out of the archive and named with the reason, in any folder and letter case, while every other file travels                                                                                      | ✅     |
| CLI-BUNDLE-037          | A declared asset that is a link is judged by the file it leads to: one that leads to an environment file, a data directory or a version control folder is refused by name, and one that leads to an ordinary file of the project travels          | ✅     |
| CLI-BUNDLE-038          | A server's own files are left out of the archive and named wherever its settings put them under `public/` or `seed/`, from the environment or the `.env`, while every other file there travels                                                    | ✅     |
| CLI-BUNDLE-039          | The uploads folder is left out of the archive and named once when it is under `public/`, and an asset or a page that names a file of it is refused by name                                                                                        | ✅     |
| CLI-BUNDLE-040          | A bundle is refused when the uploads folder is `public/` or `seed/` itself, naming `STORAGE_LOCAL_DIRECTORY`, and nothing is written                                                                                                              | ✅     |

### Private assets travel with the config (CLI-BUNDLE-009 to -011)

Per [DEC-521](../../../decisions.md), each `assets[].path` travels as `project/<path>`, beside `project/app.json`, where the loader finds it once the archive is unpacked. A missing asset file is refused before anything is written, because `bundle` validates the way `sovrium validate` does (CLI-BUNDLE-011).

**An asset that is a link** is judged by its path and by the file it leads to. When either is an environment file, or is in a data directory or a version control folder, the bundle is refused, and the name in the message is the path the config declares, since that is the line to change (CLI-BUNDLE-037, DEC-2061 Amendment 4). A link to an ordinary file of the project travels as that file.

### A server's own files never travel (CLI-BUNDLE-038 to -040)

A bundle is an app without a server's data. The settings of a server, read from the environment of the command and from the environment files of the project, say where its files are ([DEC-2061](../../../decisions.md), Amendment 5):

- **The data directory** (`SOVRIUM_DATA_DIR`): everything Sovrium writes there is left out, namely the database and its side files, `encryption-key`, `lock`, `browser-sessions`, `storage`, `history`, `reports`, `heap-snapshots`, `search-index`, `tmp`, `output.css` and `status.json`. A file somebody else keeps in that folder travels.
- **The database file** (`DATABASE_URL`) with its `-wal`, `-shm` and `-journal` files.
- **The uploads folder** (`STORAGE_LOCAL_DIRECTORY`, or `storage` in the data directory), whole, named once by its folder and never by a file in it.

Under `public/`, a shared folder's public files and `seed/`, they are left out and named by the line that names a data directory. An asset or a page that names one is refused by name, because the app would not start, or would show nothing, without it.

When the uploads folder is `public/` or `seed/` itself, nothing tells an upload from a file of the site, so the bundle is refused (CLI-BUNDLE-040):

> Error: STORAGE_LOCAL_DIRECTORY sends the uploads to `<folder>`, whose files a bundle carries — nothing was written.
>
> Set STORAGE_LOCAL_DIRECTORY to a folder of its own, such as ./uploads, then run 'sovrium bundle' again.

An uploads folder that only holds `public/`, the project folder for one, changes nothing. Pictures the site shows belong in another folder of `public/`.

These criteria run once: a bundle opens no database, and reads `DATABASE_URL` only for the place of a file.

### Files a page reads travel with the config (CLI-BUNDLE-012 to -024)

Per [DEC-835](../../../decisions.md), one rule covers every file a page reads from disk: each matched file travels as `project/<path>`, the path relative to the config directory, where `sovrium start` resolves it once the archive is unpacked. A path outside the config directory is refused by name, a file that would land on `project/app.json` is refused, a file reached twice travels once, and a content directory that does not exist yet carries nothing (CLI-BUNDLE-018).

A page-level `source.file` with no `markdown` is read as markdown when the path ends in `.md` in any case. Per [DEC-836](../../../decisions.md), that file travels too (CLI-BUNDLE-021, -022), under the same refusals (CLI-BUNDLE-023) and the same one-entry rule (CLI-BUNDLE-024). A `source.file` of any other extension is read by no renderer, so the bundle does not carry it, which is also why it can never land on `project/app.json`. Its path is held to the rule every page path keeps: written from the config's folder and inside it ([DEC-2005](../../../decisions.md)).

### The sidebar matches the source (CLI-BUNDLE-025)

A bundle carries the files `contentDir.include` matches (`CLI-BUNDLE-016`), and the sidebar of a `contentDir` page lists exactly those files, so the app a host starts from the unpacked archive draws the same sidebar as the project it was bundled from.

### A missing markdown file is a warning (CLI-BUNDLE-026)

A typo in a `markdown.file` path would ship a blank page. Per [DEC-867](../../../decisions.md), `bundle` prints a warning naming the page and the path it could not find, still writes the archive (carrying nothing for that page), and exits 0, exactly as `sovrium validate` does (`CLI-COMMANDS-VALIDATE-014`). A `contentDir` directory that holds no files stays silent: a translation not written yet is legitimate (`CLI-BUNDLE-018`).

### Shared folders

An app may list folders outside its own under `sharedFolders` ([shared config folders](../shared-config-folders.md), `US-CLI-SHARED-CONFIG-FOLDERS-001`). A `$ref` into a listed folder is inlined like any other (`CLI-BUNDLE-030`), the listed folders' public files travel under `public/` (`CLI-BUNDLE-031`), and the refusal of CLI-BUNDLE-004 applies to a `$ref` outside the app **and** every listed folder (`CLI-BUNDLE-032`). A file a page reads by path stays inside the app's folder: CLI-BUNDLE-017 and -023 hold for a page defined in a shared file too (`CLI-BUNDLE-033`).

### Implementation References

- Validation: `loadConfigForValidationWithSources` + `validateParsedConfig` (`src/cli/commands/validate.ts`) — the bundle validates through exactly these, so its refusal IS the validate report.
- Config graph and the out-of-tree refusal: `collectConfigEntries` in `src/application/use-cases/server/config-tree-entries.ts`, the module both `backup` and `bundle` use.
- What a server keeps, and where its settings put it: `src/domain/kernel/identity/left-out-path.ts`, `src/cli/runtime/server-files.ts`; what the bundle does with it: `src/application/use-cases/server/bundle-left-out.ts`, `src/application/use-cases/server/bundle-asset-entries.ts`.
- Archive writing and sha256: `BackupWorkspace.writeArchive` / `sha256`.
- Static directory resolution: `resolveDefaultPublicDir`, `readPublicDirEnv` and the `none` opt-out in `src/cli/commands/option-parsing.ts` — where the extracted-bundle default (CLI-BUNDLE-007) sits, since a host runs `sovrium start project/app.json` from the unpacked root.
- Consumers: `sovrium deploy` (uploads the archive) and the Sovrium Cloud intake (verifies it before storing it).
