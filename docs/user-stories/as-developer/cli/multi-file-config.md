# Multi-File YAML Configuration

> **Feature Area**: CLI - Multi-File Configuration
> **Schema**: `src/domain/models/app/`
> **E2E Specs**: `specs/cli/multi-file-config.spec.ts`
> **Decision**: writing back through `$ref`: DEC-936, DEC-937, DEC-938, DEC-939

---

## Overview

Sovrium supports splitting large YAML configurations into multiple files using `$ref` references. This allows developers to organize complex configurations by domain (tables, pages, theme) across separate files, with automatic resolution, cycle detection, and validation support.

---

## US-CLI-MULTI-FILE-CONFIG: Multi-File YAML Configuration with $ref

**As a** developer,
**I want to** split my YAML configuration across multiple files using `$ref` references,
**so that** I can organize complex configs by domain with automatic resolution, cycle detection, and validation support.

### Configuration

```yaml
# app.yaml
name: My App
tables:
  $ref: './tables.yaml'
pages:
  $ref: './pages.yaml'
theme:
  colors:
    primary: '#3b82f6'
```

```yaml
# tables.yaml
- id: 1
  name: users
  fields:
    - id: 1
      name: email
      type: email
```

### Entity-per-file (array of `$ref`)

When a section grows large enough that grouping every entity in a single
file feels cluttered, each array element can itself be a `$ref` pointing to
a dedicated entity file. The referenced file's content replaces the array
node verbatim (no array splicing — one file per entity).

```yaml
# app.yaml
name: My App
tables:
  - $ref: ./config/tables/contacts.yaml
  - $ref: ./config/tables/deals.yaml
  - $ref: ./config/tables/tasks.yaml
pages:
  - $ref: ./config/pages/home.yaml
  - $ref: ./config/pages/about.yaml
```

```yaml
# config/tables/contacts.yaml
name: contacts
fields:
  - name: email
    type: email
    required: true
```

```yaml
# config/tables/deals.yaml
name: deals
fields:
  - name: amount
    type: number
```

Inline entries and `$ref` entries can also be mixed within the same array;
order is preserved as written.

### A `$ref` that names a component template

`$ref` also places a component template from `app.components` by its name.
The two meanings are told apart by the value alone: a **bare name** (no `/`,
no `\`, no `.`) is a template name and is never read from disk; anything
**path-shaped** (`./partial.yaml`, `../shared/x.yaml`, `footer.yaml`,
`partials/hero.json`) is a file. A template name cannot contain a `/` or a
`.`, so no value can mean both, and a bare name is never resolved as a file (the loader reads only `.yaml`, `.yml` and `.json` files). A template with no
`$variable` placeholders is placed with `$ref` alone; an absent `vars` reads
as no values. A bare name matching no template is refused with a message
naming both readings.

### CLI Usage

```bash
# Validate resolves $ref before schema validation
sovrium validate app.yaml

# Watch mode monitors all referenced files
sovrium start app.yaml --watch
```

### Writing back through `$ref`

A config split into partials is one config to every command that writes it, not only to the ones that read it. `sovrium design-system import --write` (the page import `--pages`, its `--tokens`, and the token import) writes each changed value into the file that holds it:

- a page edit into the page's own partial, on the line of the value when only values changed;
- an edit to translated copy into the language file `languages.translations.<lang>` includes;
- a colour into the `design` partial, or into the file a nested `$ref` inside it includes;
- a value of a fragment several pages include into that fragment, once, and only when every board drawing it draws the same value.

An include is never replaced by its content. The whole config is judged before a byte is written, and one refusal anywhere (an invalid result, a fragment drawn two ways, a partial outside the config's folder) writes no file at all. Every change names its `file` and its `pathInFile`, in the dry run as in the write.

### `$ref` into a shared folder

An app lists the outside folders it reads under `sharedFolders` ([shared config folders](./shared-config-folders.md), `US-CLI-SHARED-CONFIG-FOLDERS-001`): every command accepts a `$ref` into a listed folder and refuses any other outside `$ref` (`CLI-MULTIFILE-037` to `-041`). An app without the key declares no such folder: `validate` and `start` accept an outside `$ref`, while `bundle`, `backup`, the history and the config MCP refuse it. Writing back through `$ref` refuses a partial outside the config's folder (CLI-MULTIFILE-034).

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                                                                                                  | Status |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-MULTIFILE-001          | `$ref` loads content from external YAML file                                                                                                                                                                               | ✅     |
| CLI-MULTIFILE-002          | Resolved config is equivalent to inline config                                                                                                                                                                             | ✅     |
| CLI-MULTIFILE-003          | Multiple `$ref` properties are resolved independently                                                                                                                                                                      | ✅     |
| CLI-MULTIFILE-004          | All referenced files are loaded and merged correctly                                                                                                                                                                       | ✅     |
| CLI-MULTIFILE-005          | Nested `$ref` in referenced files are resolved recursively                                                                                                                                                                 | ✅     |
| CLI-MULTIFILE-006          | Circular references are detected and reported as error                                                                                                                                                                     | ✅     |
| CLI-MULTIFILE-007          | Inline properties and `$ref` properties coexist                                                                                                                                                                            | ✅     |
| CLI-MULTIFILE-008          | Paths resolve relative to the file containing the `$ref`                                                                                                                                                                   | ✅     |
| CLI-MULTIFILE-009          | Nested relative paths resolve correctly across directories                                                                                                                                                                 | ✅     |
| CLI-MULTIFILE-010          | Missing referenced file reports path and line number                                                                                                                                                                       | ✅     |
| CLI-MULTIFILE-011          | Circular reference reports the cycle path                                                                                                                                                                                  | ✅     |
| CLI-MULTIFILE-012          | Invalid YAML in referenced file reports source file                                                                                                                                                                        | ✅     |
| CLI-MULTIFILE-013          | `sovrium validate` resolves `$ref` before validation                                                                                                                                                                       | ✅     |
| CLI-MULTIFILE-014          | Validation errors reference the correct source file                                                                                                                                                                        | ✅     |
| CLI-MULTIFILE-015          | Editing a `$ref` referenced file re-validates as Valid (validate-only; the live `--watch` reload is CLI-START-WATCH-GRAPH-004)                                                                                             | ✅     |
| CLI-MULTIFILE-016          | A newly added `$ref` file re-validates as Valid (validate-only; the live `--watch` reload is CLI-START-WATCH-GRAPH-007)                                                                                                    | ✅     |
| CLI-MULTIFILE-017          | Array-element `$ref` resolves to a full entity object                                                                                                                                                                      | ✅     |
| CLI-MULTIFILE-018          | Mixed array of inline entities and `$ref` entries preserves order                                                                                                                                                          | ✅     |
| CLI-MULTIFILE-019          | Array-element `$ref` is a full-object replacement (no splicing)                                                                                                                                                            | ✅     |
| CLI-MULTIFILE-020          | Circular references at the array-element level are detected                                                                                                                                                                | ✅     |
| CLI-MULTIFILE-021          | Validation errors attribute the array-element source file                                                                                                                                                                  | ✅     |
| CLI-MULTIFILE-022          | Missing array-element referenced file reports its path                                                                                                                                                                     | ✅     |
| CLI-MULTIFILE-023          | Malformed YAML in an array-element file reports the source file                                                                                                                                                            | ✅     |
| CLI-MULTIFILE-024          | Editing an array-element referenced file re-validates as Valid (validate-only; the live `--watch` reload is CLI-START-WATCH-GRAPH-005)                                                                                     | ✅     |
| CLI-MULTIFILE-025          | A bare `$ref` name places the `app.components` template of that name in a single-file YAML config, without `vars`                                                                                                          | ✅     |
| CLI-MULTIFILE-026          | A page partial places templates by bare name, with and without `vars`                                                                                                                                                      | ✅     |
| CLI-MULTIFILE-027          | Every path-shaped `$ref` (`./`, `../`, bare filename with an extension, JSON) still includes its file next to a template placed by name                                                                                    | ✅     |
| CLI-MULTIFILE-028          | A bare `$ref` that names no template is refused, and the message names both possible meanings (template and file)                                                                                                          | ✅     |
| CLI-MULTIFILE-029          | The page import writes a page edit on its one line of the page's own partial, names the file and the position of each change, leaves the config and every other partial byte for byte, and changes nothing the second time | ✅     |
| CLI-MULTIFILE-030          | An edit to translated copy is written on its key's line of the language file the config includes                                                                                                                           | ✅     |
| CLI-MULTIFILE-031          | A value of a file several pages include is written once when every board draws it the same, and refused naming the file and each page when the boards disagree, with nothing written                                       | ✅     |
| CLI-MULTIFILE-032          | Removing a node from a page whose list includes a fragment keeps the include in place, rewrites that page's file only and leaves the fragment untouched                                                                    | ✅     |
| CLI-MULTIFILE-033          | The token import writes a colour into the partial that holds it, a JSON partial keeping its layout, and leaves the config and the `design` partial untouched                                                               | ✅     |
| CLI-MULTIFILE-034          | A value held by a partial outside the config's folder is refused naming that file, and no file is written, the other edits included                                                                                        | ✅     |
| CLI-MULTIFILE-035          | A result that fails validation in one partial is refused before any file is written, so an edit valid in another partial is not written either                                                                             | ✅     |
| CLI-MULTIFILE-036          | With `--page`, the page import writes only the named page, exactly the files its dry run lists, and leaves a page left out byte for byte, even when the config has since changed that page's structure                     | ✅     |
| CLI-MULTIFILE-037          | An app listing `../../brand-kit` under `sharedFolders` validates and starts with the design tokens and the component template it reads from that folder                                                                    | ✅     |
| CLI-MULTIFILE-038          | Once an app lists shared folders, a `$ref` into a sibling folder it does not list is refused by `validate`, naming the file; the same config without `sharedFolders` still validates                                       | ✅     |
| CLI-MULTIFILE-039          | A listed folder that is absolute, missing, contains the app, or sits inside another listed folder is refused by `validate`, naming the entry                                                                               | ✅     |
| CLI-MULTIFILE-040          | `sharedFolders` reached through a `$ref` is refused by `validate`: the list is written in the root config file                                                                                                             | ✅     |
| CLI-MULTIFILE-041          | A `$ref` that leaves a listed folder, by `../` or through a symbolic link, is refused by `validate`, naming the file                                                                                                       | ✅     |
| CLI-MULTIFILE-REGRESSION   | Complete multi-file `$ref` workflow passes regression test                                                                                                                                                                 | ✅     |
| CLI-MULTIFILE-REGRESSION-2 | A pricing site places its templates by name across split files, and a typo is refused                                                                                                                                      | ✅     |

### Implementation References

- **Local files and `$ref`**: `src/infrastructure/config/file-loader.ts`, `src/infrastructure/config/ref-resolver.ts`
- **TypeScript import graph**: `src/infrastructure/config/ts-config-graph.ts`
- **Writing back through `$ref`**: `src/domain/kernel/config-parsing/ref-write-back.ts`, `src/domain/kernel/config-parsing/ref-text-write-back.ts`

---

## Coverage Summary

| User Story               | Title                         | Spec Count             | Status   |
| ------------------------ | ----------------------------- | ---------------------- | -------- |
| US-CLI-MULTI-FILE-CONFIG | Multi-File YAML Configuration | 41 + 2 regressions     | Complete |
| **Total**                |                               | **41 + 2 regressions** |          |

## Authoring Guidance

See `init-command.md` (CLI-INIT-016) for the authoring convention the
`sovrium init`-generated `CLAUDE.md` recommends to new operators —
specifically when to reach for `$ref` (the "one purpose per file" rule
and the domain → entity two-level split).
