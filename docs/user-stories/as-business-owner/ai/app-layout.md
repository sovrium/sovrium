# Every App Has the Same Files

> **Feature Area**: App changes - the files an app is written in, whichever way it began
> **Role**: Business owner
> **E2E Specs**: `specs/ai/app-layout.spec.ts`
> **Decisions**: DEC-2173, amendment A1, in [decisions.md](../../decisions.md)
> **Companion Stories**: [my app changes the same way in one file or in many](edit-operations-files.md) (`US-AI-EDIT-OPERATIONS-FILES`)

## Context

An app can begin from a description, from a template, from a bundle, or from what an import brings.
An AI that learned the files of one of them must know those of the others.

---

## US-AI-APP-LAYOUT: Every app has the same files

**As a** business owner,
**I want to** find my app laid out the same way whichever way it began,
**so that** any AI I ask can go on from where another stopped, and a template is only an app further along.

**Status**: `[x]` Complete

### The layout

| What it holds                                                                                                                                | Where it is written                                               |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| The name of the app, its short facts (`displayName`, `version`, `description`, `badge`, `admin`), `sharedFolders`, and the list of its files | `app.yaml`                                                        |
| Each table, page, form, automation, component, agent, connection and signature                                                               | `config/<key>/<name>.yaml`, one a file                            |
| Each bucket, action, read model, system source, and decision (named by its id)                                                               | `config/<key>/<name>.yaml`, one a file                            |
| The sign-in, the design and the languages                                                                                                    | `config/auth.yaml`, `config/design.yaml`, `config/languages.yaml` |
| `analytics`, `consent`, `notifications`, `llms`, `install`, `palette`, `postgres`                                                            | `config/<key>.yaml`                                               |
| The lists read as one: `env`, `redirects`, `links`, `assets`, `glossary`                                                                     | `config/<key>.yaml`                                               |
| A piece of one page                                                                                                                          | `config/pages/_<name>.yaml`                                       |
| What the library installs                                                                                                                    | `library/<kind>/<name>.yaml`                                      |

Only the first keys of the app are split, never what is inside one. A key whose value is one word
(`analytics: true`) stays in `app.yaml`.

It holds from the first table or page. A file is named exactly as the thing is stored, as the files of
`seed/` are.

### What is left as it is

An app written another way runs and is edited where it is written: nothing converts it. A
configuration published at an address is copied as its author wrote it. A file an outside AI writes
itself is written as it was sent. An app in TypeScript keeps its own modules.

### Implementation References

- The layout, once: one table in the domain, read by every road below and by the manual
- Roads: `src/cli/commands/init/default-scaffold.ts`, `src/cli/commands/init/from-bundle-write.ts`, `src/cli/commands/init/from-template.ts`, `src/cli/commands/import/config-patch.ts`, `src/cli/commands/design-system/import-pages-apply.ts`, `src/cli/commands/mcp-config-write.ts`

### Acceptance Criteria

| Spec ID               | Criterion                                                                                                                                                                                                                                                                   | Status |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-LAYOUT-001        | GIVEN an empty folder, WHEN an app is begun in French, THEN `app.yaml` holds its name, its description and the list of its files, the sign-in and the languages have a file each, and it is valid                                                                           | ✅     |
| CLI-LAYOUT-002        | GIVEN an app begun empty, WHEN two kinds of thing, a page, a form, an automation and a colour are asked for, THEN each is in the file the layout names, nothing of them is in `app.yaml`, and the app is valid                                                              | ✅     |
| CLI-LAYOUT-003        | GIVEN the templates of the catalogue, WHEN their files are read, THEN every table, page, form, automation, component, agent, connection and signature is in the file the layout names, under its own name                                                                   | ✅     |
| CLI-LAYOUT-004        | GIVEN an app in many files made into a bundle, WHEN an app is begun from it, THEN it has the files of the layout, and holds the same app                                                                                                                                    | ✅     |
| CLI-LAYOUT-005        | GIVEN an app and a table exported from another tool, WHEN it is imported, THEN the table it adds has a file of its own, and the app keeps every line it had                                                                                                                 | ✅     |
| CLI-LAYOUT-006        | GIVEN a page drawn that the app does not have, WHEN the drawing is imported, THEN that page has a file of its own and `app.yaml` gains one line                                                                                                                             | ✅     |
| CLI-LAYOUT-007        | GIVEN an app from a template with a table changed, a page removed and a table added, WHEN it is reset to the template, THEN every file of the template’s configuration is what the template holds, the app shows no more than the template, and the records are still there | ✅     |
| CLI-LAYOUT-008        | GIVEN an outside AI tool, WHEN it writes `app.yaml` with a second table inside it, THEN the file is written as it was sent, and the answer names the file where that table belongs                                                                                          | ✅     |
| CLI-LAYOUT-009        | GIVEN an app with no design of its own, WHEN design colours are imported, THEN they are in a file of their own that `app.yaml` names, and colours imported again change that file alone                                                                                     | ✅     |
| CLI-LAYOUT-010        | GIVEN an app in one file, WHEN a word and then a rule of the business are remembered, THEN both are in `config/glossary.yaml`, the second changes that file alone, and the app keeps every line it had                                                                      | ✅     |
| CLI-LAYOUT-011        | GIVEN an app with no variable, or with its variables in the root file already, WHEN an import adds variables, THEN they are in one file of their own, `config/env.yaml`, or beside the ones the root file holds                                                             | ✅     |
| CLI-LAYOUT-012        | GIVEN the templates of the catalogue, WHEN their first keys are read, THEN each is in the file the layout names                                                                                                                                                             | ✅     |
| CLI-LAYOUT-REGRESSION | An app begun empty and built by requests, the same app through a bundle, and a template reset, each in the files of the layout                                                                                                                                              | ✅     |
