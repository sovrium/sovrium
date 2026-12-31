# Shared Config Folders

> **Feature Area**: CLI - Multi-File Configuration
> **Schema**: `sharedFolders`, `src/domain/models/app/shared-folders/shared-folders.ts`
> **E2E Specs**: `specs/cli/multi-file-config.spec.ts`, `specs/cli/commands/start.spec.ts`, `specs/cli/serving-static-assets/public-directory-configuration.spec.ts`, `specs/cli/commands/bundle.spec.ts`, `specs/cli/commands/backup-restore.spec.ts`, `specs/cli/config-history.spec.ts`, `specs/cli/commands/mcp-config-write.spec.ts`, `specs/assets/assets.spec.ts`
> **Decision**: DEC-1793
> **Siblings**: [Multi-file configuration](./multi-file-config.md), [bundle](./commands/bundle.md), [backup and restore](./commands/backup-restore.md), [config history](./config-history.md), [config MCP writes](./commands/mcp-config-write.md), [start](./commands/start.md), [serving static assets](./serving-static-assets.md), [assets](../assets/assets.md)
> **Status**: `[~]` Partial — the declared folders are complete (21 of 21 criteria); combining a shared list with an app's own entries is not designed

---

## Overview

A team running several Sovrium apps from one repository wants them to share one brand kit (design tokens, component styles, fonts and logos), one set of component templates, and the connections and environment declarations every app uses, instead of copying the kit into each app and letting the copies drift.

The layout this serves:

```
atelier-suite/
  brand-kit/
    design.yaml            # tokens and design.components
    public/brand/          # fonts, logos, favicons, served at /brand/…
  shared/
    templates.yaml         # component templates
    connections.yaml
    env.yaml
  apps/
    crm/app.yaml
    portal/app.yaml
```

An app names the folders outside its own that it may read, and every command honours that list and nothing wider. A `$ref` replaces the whole node it stands in; combining a shared list (connections, templates, component styles) with an app's own entries is the second story, not designed.

### Inspiration

Vite refuses to serve a file outside its workspace root unless the folder is listed in `server.fs.allow`; Docker BuildKit reads only its build context plus folders passed as named contexts; Hugo mounts a theme's static folder under the project's, the project's file winning a collision. Sovrium takes the explicit list and the layered static folder, and adds what a deployable archive needs: everything a shared folder contributes is copied into the bundle, so the host never needs the shared folder.

---

## US-CLI-SHARED-CONFIG-FOLDERS-001: Read config from declared folders outside the app

**As a** developer running several Sovrium apps from one repository,
**I want to** list, in an app's config, the folders outside the app that it may read,
**so that** every app uses the same brand kit and shared config while `bundle`, `deploy`, `backup`, the config history and the config MCP keep refusing every other outside file.

### Configuration

```yaml
# atelier-suite/apps/crm/app.yaml
name: crm
sharedFolders:
  - ../../brand-kit
  - ../../shared
design:
  $ref: ../../brand-kit/design.yaml
components:
  $ref: ../../shared/templates.yaml
connections:
  $ref: ../../shared/connections.yaml
```

### Behavior

**The declaration.**

- `sharedFolders` lists folder paths relative to the config file's folder. It is written in the root config file itself (or the object an `app.ts` exports), never reached through a `$ref`.
- In an app without `sharedFolders`, `validate` and `start` accept an outside `$ref`, while `bundle`, `deploy`, `backup`, the config history and the config MCP refuse it by name.
- An app with `sharedFolders` may read files inside its own folder and inside the folders it lists, and nothing else: every command, `validate` and `start` included, refuses an outside `$ref` that is not in a listed folder, naming the file.
- A listed folder is refused, naming it and the reason, when it is absolute, missing or not a folder, the app's own folder or inside it, a folder that contains the app (the filesystem root and the home folder included), a system folder, inside or around another listed folder, or listed twice. Two listed folders may not end with the same name: that name labels the folder in archives and reports.
- Every check uses real paths: a `../` or a symbolic link that leaves a listed folder is outside it.
- A listed folder's `.env` is never read.

**Static files.** A listed folder's `public/` subfolder is served under the app's own public folder, and `sovrium build` copies it into the static site by the same rules: a file is looked up in the app's public folder first, then in each listed folder's `public/`. The app's own file wins at a shared path. The same path in two listed folders is refused at start and at bundle time, naming both files. A file whose real path leaves its listed folder is never served. `SOVRIUM_PUBLIC_DIR` replaces the app's own public folder only; `SOVRIUM_PUBLIC_DIR=none` serves no static file at all.

**Files read by path stay in the app.** An asset, a `markdown.file`, a `source.file` or a `contentDir` is found from the app's config folder wherever it is written, a shared partial included, and must stay inside the app's folder.

**Bundle and deploy.** A bundle inlines the shared config into `project/app.json` and copies the listed folders' public files into `public/` with the same precedence. `project/app.json` carries no `sharedFolders`, so an unpacked bundle starts with no shared folder present.

**Backup and restore.** A backup also carries the listed folders' config files the app reads, under `shared/<folder name>/`. A restore writes the app's files and never writes into a listed folder; it names each shared file that is missing or different on disk, and leaves it as it is.

**Config history.** A version also records the listed folders' config files the app reads. `history diff` shows a change made in them, under the same masking of secrets. `history restore` writes the app's own files only and names each shared file it leaves as it is.

**Config MCP.** An AI client reads shared config and lists shared files, marked read-only. A write into a listed folder is refused, and so is any change to `sharedFolders`: a client never widens what it may read.

**TypeScript configs.** An `app.ts` may import modules from a listed folder; an import from anywhere else outside the app is refused by `bundle`, `backup` and the history, as a `$ref` is.

### Acceptance Criteria

Each criterion of this story is a row of the story that owns the command it changes, so it sits beside the rule it extends and is checked against that story's spec file:

| Where the criterion lives                                            | Criteria                                                   |
| -------------------------------------------------------------------- | ---------------------------------------------------------- |
| [Multi-file configuration](./multi-file-config.md)                   | CLI-MULTIFILE-037 to 041: the declaration and the refusals |
| [`sovrium start`](./commands/start.md)                               | CLI-COMMANDS-START-018: the project-directory jail         |
| [Serving static assets](./serving-static-assets.md)                  | CLI-SERVE-STATIC-030 to 032: the layered public folders    |
| [`sovrium build`](./commands/build.md)                               | CLI-COMMANDS-BUILD-021: the static build copies them too   |
| [`sovrium bundle`](./commands/bundle.md)                             | CLI-BUNDLE-030 to 033: a self-contained archive            |
| [Backup and restore](./commands/backup-restore.md)                   | CLI-BACKUP-RESTORE-045 and 046                             |
| [Config history](./config-history.md)                                | CLI-HISTORY-038 and 039                                    |
| [Config MCP writes](./commands/mcp-config-write.md)                  | CLI-MCP-WRITE-028 and 029                                  |
| [Where a config write may go](./commands/mcp-config-write-places.md) | CLI-MCP-WRITE-052: protected locations of a listed folder  |
| [Assets](../assets/assets.md)                                        | APP-ASSETS-013: files read by path stay in the app         |

### Implementation Notes

- The checks of a listed folder are a load-time rule, run before any outside file is opened; the schema checks only each entry's shape.
- The jail `SOVRIUM_PROJECT_DIR` sets (the desktop app, the config MCP) becomes the app's folder plus the folders the root config on disk lists.
- The archive formats: a bundle holds nothing of its own for shared folders; a backup holds `shared/` entries, which the restore of an engine without this feature refuses.
- Not covered end to end: the `app.ts` import rule (`src/infrastructure/config/file-loader.test.ts`, `shared-folder-rules.test.ts`), and the system-folder and same-name refusals (`src/domain/kernel/config-parsing/shared-folder-rules.test.ts`), the refusal of `sharedFolders` reached through a `$ref` and of a listed folder named like one under the app's own `shared/` (`file-loader.test.ts`, `shared-folder-rules.test.ts`), and the config MCP's landing-path refusals and undo (`src/cli/commands/mcp-config-shared-folders.test.ts`, `config-history-store.test.ts`).
- A TypeScript root's `sharedFolders` is not read by the config history: an `app.ts` importing from a listed folder keeps its shared modules out of a version.

### Implementation References

- **The declaration and its rules**: `src/domain/models/app/shared-folders/shared-folders.ts` (shape), `src/domain/kernel/config-parsing/shared-folder-rules.ts` (`judgeSharedFolders`, the outside-file and public-collision messages).
- **Loading and the jail**: `src/infrastructure/config/shared-folders.ts` (`confinementFor`, `assertReadable`, `sharedPublicLayers`), `ref-resolver.ts` (`followRef`), `file-loader.ts` (`assertTsGraphConfined`).
- **Bundle and backup**: `src/application/use-cases/server/config-tree-entries.ts` (`shared/<label>/` entries), `bundle-shared-public.ts`, `restore-shared-files.ts`, `backup-manifest.ts` (`SHARED_PREFIX`).
- **Public roots**: `src/infrastructure/server/build-domain-app.ts`, `route-setup/static-assets.ts`.
- **History**: `src/cli/commands/history-shared-files.ts`, wired into `config-history-copy.ts`, `config-history-store.ts`, `history-diff.ts`, `history-restore.ts`.
- **MCP**: `src/cli/commands/mcp-config-shared-folders.ts`, wired into `mcp-config-write.ts`.

---

## US-CLI-SHARED-CONFIG-FOLDERS-002: Combine a shared list with an app's own entries

**As a** developer whose apps share a brand kit and shared config,
**I want to** take a shared list (connections, component templates, component styles, environment declarations) and add or override entries of my own in one app,
**so that** an app that needs one more connection or one different button style does not have to copy the whole shared file.

### Behavior

Not designed. A `$ref` replaces the whole node it stands in, with no splicing: an app cannot take the shared `connections` and add one of its own. Whatever the design, a bundle carries the resolved result, so a host is not affected.

Open questions, to settle before any criterion is written:

1. The syntax: a merge list beside `$ref`, a `$ref` that accepts local siblings, or a per-section `extends`.
2. The identity of an entry in each list (`name` for connections, templates and environment declarations; the component for component styles), and whether tables can ever be combined.
3. A local entry with the same identity as a shared one: the local one wins whole, the two are merged, or it is refused.
4. Removing an inherited entry in one app.
5. The order of the combined list.
6. How validation errors, `history diff` and the config MCP say which file a combined value came from, and where an MCP write to a combined entry lands.
7. Whether maps (`design.colors`) combine as well as lists.

### Acceptance Criteria

| Spec ID | Criterion                                                      | Status |
| ------- | -------------------------------------------------------------- | ------ |
| —       | No criterion yet: written once the questions above are decided | [ ]    |

### Implementation References

- **The replacement rule**: `src/infrastructure/config/ref-resolver.ts`; criterion CLI-MULTIFILE-019 in [multi-file-config.md](./multi-file-config.md).

---

## Coverage Summary

| User Story                       | Title                                             | Spec Count                 | Status      |
| -------------------------------- | ------------------------------------------------- | -------------------------- | ----------- |
| US-CLI-SHARED-CONFIG-FOLDERS-001 | Read config from declared folders outside the app | 21 (in the owning stories) | Complete    |
| US-CLI-SHARED-CONFIG-FOLDERS-002 | Combine a shared list with an app's own entries   | 0                          | Not Started |
| **Total**                        |                                                   | **21**                     |             |
