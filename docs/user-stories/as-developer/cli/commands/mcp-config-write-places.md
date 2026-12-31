# Where a Config Write May Go (One Root, and Shared Folders Too)

> **Feature Area**: CLI - MCP (stdio transport, write surface)
> **Command**: `MCP_CONFIG_WRITE=1 sovrium mcp --project <dir>`
> **E2E Specs**: `specs/cli/commands/mcp-config-write-places.spec.ts`
> **Companion Stories**: [config write tools](./mcp-config-write.md) (`US-CLI-COMMANDS-MCP-CONFIG-WRITE`, the eight bounds these criteria extend) · [shared config folders](../shared-config-folders.md) (`US-CLI-SHARED-CONFIG-FOLDERS-001`)

---

## US-CLI-COMMANDS-MCP-CONFIG-WRITE-PLACES: A config write keeps one root file, and protected places stay protected everywhere

**As a** person who lets an AI client edit my app,
**I want to** know that a write never adds a second root config file and never points my app at a protected place, in my project or in a folder it shares,
**so that** the file I open is always the one my app runs from, and only configuration is read as configuration.

**Status**: `[x]` Complete

### Rules

- **One root config file per app.** The app is read from one file at the project root. A write that
  would create another default root name there (`app.yaml`, `app.yml`) is refused, and the refusal
  names the current root. Names are compared as the volume compares them, letter case included.
  Writing the current root is an ordinary write, and so is a partial of that name in a subfolder.
  The several-apps form offers no whole-file tool, so it takes no such write.
- **A protected location is protected inside a shared folder too.** A `$ref` to a file under the
  `.claude/`, `.git/` or `.sovrium/` of a folder listed under `sharedFolders` is refused by its place,
  before the file is read: the refusal names the location, and the answer repeats nothing the file
  holds. An ordinary file of the shared folder is accepted.
- **A hidden place is protected, at any depth.** Any part of a path that starts with a dot, inside the
  project or inside a shared folder, makes it one: a hidden file (`.mcp.json`) or a file of a hidden
  folder (`apps/crm/.claude/`, `.github/`). Hidden places hold the settings of other programs, never an
  app's configuration. A write, a read and a `$ref` are refused, naming the hidden part and
  nothing the file holds. What sits above the project or the shared folder is not judged. There is no
  exception, `public/.well-known/` included: such a file belongs to the domain's owner, who edits it by
  hand. The server still starts on an app that points at one, under the app's own name, and a write that
  takes the reference out is accepted.
- **An asset is an ordinary file.** An `assets` entry a write or a going back adds or changes names
  a file outside hidden folders and the data directory, links followed. An entry the config already holds,
  unchanged, stops no other edit, and a config written by hand is not judged. No edit operation declares an
  asset.
- **The tools' name comes from an ordinary place.** When the root's `name` is a `$ref` to a protected
  file, the tools keep the fallback name (`sovrium_…`) and nothing the server says repeats the file.
- **One root, wherever the root is.** "Beside the current root" means in the root's own folder, also when
  the project folder is above it. The current root is the one on disk at the time of the write, not at
  the start of the session. Another root name at the project's own root stays refused.
- **Visible files stay in reach.** Any other YAML or JSON file of the project can be read and written,
  a `package.json` or a `docker-compose.yml` included, whether or not the app reads it. The manual says
  so where the tools are switched on. A list of refused names would always miss one.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                                                                                                                                                                          | Status |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-MCP-WRITE-051               | An app has one root config file: a write that would create another default root name at the project root, in any letter case the volume takes as the same name, is refused naming the current root; the current root and a partial of that name in a subfolder are written                                                                         | ✅     |
| CLI-MCP-WRITE-052               | A protected location is protected inside a shared folder too: a config that points at a file under its `.claude/`, `.git/` or `.sovrium/` is refused naming the location, and the answer repeats nothing the file holds; an ordinary file of the shared folder is accepted                                                                         | ✅     |
| CLI-MCP-WRITE-053               | A hidden file, or a file in a hidden folder at any depth of the project (`.mcp.json`, `.github/`, `apps/crm/.claude/`), is refused for a write, a read and a `$ref`, naming the hidden part and nothing the file holds; ordinary partials are written and read, and an app that already points at one is served under its name and can be repaired | ✅     |
| CLI-MCP-WRITE-054               | A hidden place inside a shared folder is refused too, naming it; a project or a shared folder that itself sits under a hidden folder works as any other                                                                                                                                                                                            | ✅     |
| CLI-MCP-WRITE-055               | The name the tools are served under is never read from a protected place: a root whose `name` points at one gets the fallback name, and nothing the server says repeats the file; a name read from an ordinary file still names the tools                                                                                                          | ✅     |
| CLI-MCP-WRITE-056               | A second root config is refused beside the root of an app kept in a subfolder of the project, and beside a root renamed since the session began, naming the current root; the current root and a partial of that name in a subfolder are written                                                                                                   | ✅     |
| CLI-MCP-WRITE-057               | An `assets` entry added or changed whose file is in a hidden folder or the data directory, links followed, is refused naming the asset and the place, and saying to copy the file; an ordinary asset is written, and an app that already declares a hidden one takes every other edit, by file and by operation                                    | ✅     |
| CLI-MCP-WRITE-058               | Going back in the desktop chat to a version that declares an asset of a hidden folder, taken out since, is refused and writes nothing; one of an ordinary folder is brought back                                                                                                                                                                   | ✅     |
| CLI-MCP-WRITE-PLACES-REGRESSION | One root config per app, and no hidden place in the project or a shared folder, with ordinary neighbours written                                                                                                                                                                                                                                   | ✅     |

### Implementation References

- **The places a write and a `$ref` may name**: `src/cli/commands/mcp-config-write-guards.ts` (`openedTarget`, `refAdmission`).
- **The name the tools are served under**: `src/cli/commands/mcp-app-name.ts` (`resolveAppName`).
- **The current root**: `src/cli/commands/mcp-config-write-root.ts` (`secondRootRefusal`).
- **The default root names**: `src/domain/kernel/config-parsing/default-config-files.ts` (`DEFAULT_CONFIG_FILENAMES`).
- **Shared folders**: `src/cli/commands/mcp-config-shared-folders.ts`.
