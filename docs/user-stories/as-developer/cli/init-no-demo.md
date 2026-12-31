# `sovrium init --no-demo`

> **Feature Area**: CLI — scaffold a template without the demo it ships with
> **Schema**: `src/cli/commands/init/template-manifest.ts` (the `demo` block of `template.yaml`)
> **E2E Specs**: `specs/cli/init-no-demo.spec.ts`
> **Decision**: DEC-1274 (the tool-alternative template catalog)
> **Siblings**: [init](./init-command.md), [old template names](./init-aliases.md), [init from a source](./init-from-source.md)
> **Status**: `[x]` Complete — 3 of 3 criteria green

---

## Overview

Every template the binary carries is a finished app with a demo inside it: a fictional business, its records, sometimes a tour page. The demo is what makes the template worth opening the first time. It is also what an organisation has to delete before it puts its own data in, and the person doing that has to guess which records, files and pages were demo and which were the app.

`--no-demo` removes the guess. The template declares its demo in its `template.yaml`:

```yaml
demo:
  seed: true # the template's seed/ folder is demo data
  glance: '**Demo**: a sales team at Kestrel with 40 deals in flight'
  paths: # files or folders that exist only for the demo
    - config/pages/tour.yaml
    - public/demo
```

and `sovrium init <dir> --template <slug> --no-demo` writes the template without any of it. The app itself (tables, pages, forms, automations, design, the generated `CLAUDE.md`, `README.md` and `.env.example`) is written exactly as it would be with the demo. It is the scaffold `sovrium init <dir> --from <tool>:<source>` starts from before it brings the tool's data in.

A template that declares no `demo` block has nothing to leave out: `--no-demo` scaffolds it unchanged and says so, rather than refusing a flag that cannot hurt.

### Inspiration

Airtable, Notion and Baserow templates all ship sample rows the user deletes by hand; Notion's own duplicated templates carry "delete me" instructions in their pages. The pattern users ask for is an empty copy of the structure, which Sovrium can offer because the template states which part is demo.

## US-CLI-INIT-NO-DEMO: Scaffold a Template Without Its Demo

**As a** developer starting a real app from a template,
**I want to** scaffold the template without its demo records and demo-only files,
**so that** the project I start from holds the app's structure and nothing I have to find and delete before my own data goes in.

### Configuration

```bash
# The template with its demo
sovrium init my-app --template crm

# The same template, without the demo
sovrium init my-app --template crm --no-demo
```

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                                                                                                                                                                          | Status |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| CLI-INIT-NO-DEMO-001        | `--no-demo` without `--template` is refused before anything is written, naming both flags                                                                                                                                                                                                                          | ✅     |
| CLI-INIT-NO-DEMO-002        | `--template hello-world --no-demo` scaffolds the starter, which declares no demo, unchanged, exits 0, and says the template has no demo to leave out                                                                                                                                                               | ✅     |
| CLI-INIT-NO-DEMO-003        | For every template in the catalogue, `--no-demo` exits 0, writes the same files as the scaffold without the flag minus the template's demo (its `seed/` folder when `demo.seed` is true, and every `demo.paths` entry), its config validates, and its notes (the brief, then `PRODUCT.md`) leave out the demo line | ✅     |
| CLI-INIT-NO-DEMO-REGRESSION | A developer can scaffold any template with or without its demo                                                                                                                                                                                                                                                     | ✅     |

### Implementation Notes

- The demo is declared, never inferred. Nothing outside `demo.seed` and `demo.paths` is left out, so a template author decides what is demo by writing it down, and the loop of `CLI-INIT-NO-DEMO-003` holds every template to its own declaration.
- The generated files are rendered from the filtered tree: a `CLAUDE.md` written under `--no-demo` counts the tables and pages that were actually written, and carries no `demo.glance` line.

### Implementation References

- **Command**: `src/cli/commands/init.ts` (the flag and its refusal), `src/cli/commands/init/from-template.ts` (the tree it copies, filtered).
- **Manifest**: `src/cli/commands/init/template-manifest.ts`, the `demo` block.
- **Generated files**: `src/cli/commands/init/template-product-md.ts`, `src/cli/commands/init/portable-notes.ts`, `src/cli/commands/init/template-scaffold.ts`.
- **Manual**: the `--no-demo` paragraph of `src/cli/commands/cli-project.docs.md`.

---

## Coverage Summary

| User Story          | Title                                | Spec Count           | Status   |
| ------------------- | ------------------------------------ | -------------------- | -------- |
| US-CLI-INIT-NO-DEMO | Scaffold a Template Without Its Demo | 3 + 1 regression     | Complete |
| **Total**           |                                      | **3 + 1 regression** |          |
