# `sovrium templates`

> **Feature Area**: CLI — list the templates the binary embeds, for a person or a program
> **Schema**: none (the catalogue is data embedded in the binary, read by the CLI)
> **E2E Specs**: `specs/cli/templates-command.spec.ts`

---

## Overview

`sovrium init --template <slug>` scaffolds a project from a template the binary carries inside it. `sovrium templates` lists those templates. It reads the same embedded catalogue `init` reads, offline, and prints it — grouped by category for a person, as one JSON document for a program. Because the catalogue is read out of the binary, the list is exactly what **this** binary can scaffold: a site that pins a Sovrium version can check its template gallery against that version without fetching a source tree.

### Two outputs

- **Human** (the default): one block per category, in the order the catalogue first names it; one line per template, `slug — name: description`; `(headless)` after a template that is a headless backend rather than a website; a closing line naming `sovrium init <dir> --template <slug>`.
- **`--json`**: one document on stdout, nothing else, so it can be piped to `jq` or parsed by a script.

  ```json
  {
    "format": "sovrium-templates",
    "schemaVersion": 1,
    "engine": "0.44.0",
    "templates": [
      {
        "slug": "hello-world",
        "name": "Hello World",
        "description": "The one-page starter: the first page after sovrium init.",
        "category": "starter",
        "topics": ["sovrium", "template", "self-hosted", "starter"],
        "headless": false,
        "repository": "https://github.com/sovrium/sovrium/tree/v0.44.0/src/templates/hello-world",
        "archetype": null,
        "importFrom": [],
        "replaces": []
      }
    ]
  }
  ```

  `engine` is what `sovrium --version` prints. `templates` keeps the catalogue's order, which is the gallery's order, and is never sorted. Every row carries exactly these eleven keys (the ten above, and `jobs`, described under "What each template does, by need"): `headless` is always present as a boolean; `repository` is where the template's files can be read: its directory in the public Sovrium repository, at the tag of the binary that prints it (`https://github.com/sovrium/sovrium/tree/v<engine>/src/templates/<slug>`), for every template, the starter included; `archetype`, `importFrom` and `replaces` are always present too, as `null` or an empty list when the catalogue entry declares none. `schemaVersion` moves only when a key is removed or changes meaning.

### Offline by construction

The verb reads the embedded catalogue and nothing else: no config file, no database, no network. It runs from an empty directory, which is what `CLI-TEMPLATES-007` asserts.

---

## US-CLI-TEMPLATES-COMMAND: List the Templates the Binary Embeds

**As a** developer choosing a starting point, or a program that has to know which templates a Sovrium version ships,
**I want to** list the templates the binary carries, with their name, description and category,
**so that** I can pick one for `sovrium init --template` without guessing a name, and a site can check its template gallery against the exact version it runs.

**Status**: `[x]` Complete

### Configuration

```bash
# Every template, grouped by category
sovrium templates

# The same list as one JSON document
sovrium templates --json

# The slugs only, in gallery order
sovrium templates --json | jq -r '.templates[].slug'

# Then scaffold one of them
sovrium init my-app --template crm
```

### Acceptance Criteria

| Spec ID                  | Criterion                                                                                                                                                             | Status |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-TEMPLATES-001        | Lists every template the catalogue holds, each by its slug, with its name and description                                                                             | ✅     |
| CLI-TEMPLATES-002        | `--json` prints one parseable document with the `sovrium-templates` envelope and exactly eleven typed keys on every row                                               | ✅     |
| CLI-TEMPLATES-003        | Lists the templates in the catalogue order, never sorted                                                                                                              | ✅     |
| CLI-TEMPLATES-004        | Marks every template the catalogue ships as web-facing, and none as headless                                                                                          | ✅     |
| CLI-TEMPLATES-005        | The engine of the JSON document is the version `sovrium --version` prints                                                                                             | ✅     |
| CLI-TEMPLATES-006        | `--help` opens with `Usage:` and names the `--json` flag, and `sovrium --help` lists the verb                                                                         | ✅     |
| CLI-TEMPLATES-007        | Runs from an empty directory with no config file and no environment                                                                                                   | ✅     |
| CLI-TEMPLATES-010        | Every JSON row carries the template's jobs as the catalogue holds them: its need, or null, and its plain name and one sentence on what it does, in English and French | ✅     |
| CLI-TEMPLATES-REGRESSION | A developer can list the templates and read them as JSON, offline                                                                                                     | ✅     |

### What each template does, by need

A person who has never heard of the tool a template stands in for chooses it by what they need to get done. The catalogue says so in a `jobs` field on every entry, written in the template's overlay and checked by the template build; the shape and the rules are DEC-1970.

- **The JSON row** has a key, `jobs` (adding a key does not move `schemaVersion`):

  ```json
  {
    "need": "sell",
    "en": {
      "name": "Customers and orders",
      "does": "Follow each customer and order, and approve refunds."
    },
    "fr": {
      "name": "Clients et commandes",
      "does": "Suis chaque client et chaque commande, et valide les remboursements."
    }
  }
  ```

  `need` is one of `sell`, `hire`, `plan`, `collect-answers`, `keep-track`, `automate`, `publish`, or `null` for a template not offered by need (the starter and the API-only backend). `name` and `does` never carry a tool's name, a digit or a price; the tools are the ones listed in `scripts/build/template-sources/vendors.yaml`.

- **The human list** stays the developer's list, by category, and prints no job.
- **The desktop's ready-made door** reads the same field from the catalogue it embeds, so the words a person sees there and the words a program reads here are one set.

### Implementation Notes

- The verb reads the catalogue embedded for `init`, through one reader that `init` also uses for its template list and its web-facing set, so the two can never disagree (DEC-902, DEC-904).
- `headless` comes from the catalogue entry, where it is written only as `true`; no entry carries it, so the verb prints `false` for every entry.
- `repository` is built from the slug and the binary's version (`https://github.com/sovrium/sovrium/tree/v<version>/src/templates/<slug>`), so it names the files of exactly the template this binary scaffolds.
- Notices go to stderr; `--json` writes nothing but the document to stdout.

### Implementation References

- **Command**: `src/cli/commands/templates.ts` and `src/cli/commands/templates-render.ts`, reading through `src/cli/commands/templates-catalog.ts`; dispatched from `src/cli/index.ts`, with its help text in `src/cli/runtime/reference-help.ts`.
- **Catalogue**: `src/templates/catalog.json`, embedded into the binary for `init`.
- **Manual**: `src/cli/commands/templates.docs.md`, registered in `src/docs/sections/cli-reference.ts`.

- **Decisions**: DEC-902 (`headless` in the catalogue), DEC-904 (the verb and its JSON contract).

---

## Coverage Summary

| User Story               | Title                                | Spec Count           | Status   |
| ------------------------ | ------------------------------------ | -------------------- | -------- |
| US-CLI-TEMPLATES-COMMAND | List the Templates the Binary Embeds | 8 + 1 regression     | Complete |
| **Total**                |                                      | **8 + 1 regression** |          |
