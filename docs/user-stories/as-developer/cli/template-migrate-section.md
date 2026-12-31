# The "Coming from <tool>" section of a template

> **Feature Area**: CLI — a template that takes in a tool's data tells the people leaving that tool how to bring it
> **Schema**: `src/cli/commands/init/template-manifest.ts` (the `migrate` block of `template.yaml`)
> **E2E Specs**: `specs/cli/template-migrate-section.spec.ts`
> **Decision**: DEC-1274 (the tool-alternative template catalog), DEC-2140 (one section per tool)
> **Siblings**: [init](./init-command.md), [init from a source](./init-from-source.md), [`--no-demo`](./init-no-demo.md), [per-template Claude Code bundle](./template-claude-bundle.md)
> **Status**: `[x]` Complete — 5 of 5 criteria green

---

## Overview

A template that takes in a tool's data (Airtable's, Baserow's, and so on) is often chosen by someone who already has data in that tool. Its `template.yaml` describes how that data comes in with a `migrate` block: the tool's display name, the `sovrium import fetch` source, the token variable, the steps in order, and notes on what the import reports instead of converting.

The block becomes a `## Coming from <tool>` section of the `PRODUCT.md` that `sovrium init --template <slug>` writes, which the project's brief sends an assistant to, so an assistant asked to "bring my base in" finds the steps in the project.

The section lists the steps in the order the manifest gives them, then the notes. When the block names a `fetch` source, the section ends with the one command that does all of it from nothing: `sovrium init <dir> --from <fetch>`. A template without a `migrate` block has no such section.

A template is named for its job, so several tools may lead to the same one. Its `migrate` is then a list, one entry per tool, and the notes hold one section per tool in the order of the list, each complete on its own. A template that takes in one tool may keep the single mapping.

### Inspiration

Baserow's and NocoDB's "Import from Airtable" pages, and Notion's "Moving from Confluence" guides, put the migration steps beside the product, written for someone who already knows the tool being left. Here the same steps travel with the template, into every project scaffolded from it.

## US-CLI-TEMPLATE-MIGRATE-SECTION: Read How to Bring My Data In

**As a** developer leaving a tool for the template made to replace it,
**I want to** find, in the scaffolded project, the steps that bring my data from that tool,
**so that** I can move my own tables and records in without searching the documentation for them.

### Configuration

```yaml
# src/templates/<slug>/template.yaml
migrate:
  tool: Airtable
  fetch: 'airtable:<baseId>'
  tokenEnv: AIRTABLE_TOKEN
  steps:
    - 'Create a personal access token, then `export AIRTABLE_TOKEN=pat…`'
    - '`sovrium import fetch airtable:<baseId> --out .sovrium-imports/airtable`'
    - '`sovrium import .sovrium-imports/airtable --config app.yaml --write --apply --pages`'
  notes: |
    Interfaces, automations and scripts are reported, not imported.
```

```yaml
# A template several tools lead to: one entry per tool
migrate:
  - tool: Google Forms
    fetch: 'gforms:<formId>'
    tokenEnv: GOOGLE_TOKEN
    steps: ['…']
  - tool: Tally
    fetch: 'tally:<formId>'
    tokenEnv: TALLY_TOKEN
    steps: ['…']
```

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                                                                                                    | Status |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-TEMPLATE-MIGRATE-001        | `sovrium init <dir> --template crm` writes notes (the brief, then `PRODUCT.md`) with a `## Coming from Airtable` section carrying every step of the manifest's `migrate` block, in order, then its notes                                                                     | ✅     |
| CLI-TEMPLATE-MIGRATE-002        | A template without a `migrate` block (hello-world) writes notes with no `## Coming from` section, while the crm template's have one                                                                                                                                          | ✅     |
| CLI-TEMPLATE-MIGRATE-003        | A template whose `migrate` block names no `fetch` source (staff-requests, read from a file export) writes a `## Coming from Microsoft Forms` section with every step in order, then its notes, and no `sovrium init <dir> --from` line                                       | ✅     |
| CLI-TEMPLATE-MIGRATE-004        | When the `migrate` block names a `fetch` source, the section's last line in the notes names `sovrium init <dir> --from <fetch>`                                                                                                                                              | ✅     |
| CLI-TEMPLATE-MIGRATE-005        | A template whose `migrate` lists several tools writes one `## Coming from <tool>` section per tool, in the order of the list, each with its own steps in order, its own notes and, for a tool with a `fetch` source, its own `--from` line, and none of another tool's steps | ✅     |
| CLI-TEMPLATE-MIGRATE-REGRESSION | A developer leaving Airtable or Microsoft Forms reads, in the scaffolded project, how to bring their data in                                                                                                                                                                 | ✅     |

### Implementation Notes

- The section is rendered from `template.yaml` alone, by `sovrium init`'s template renderer.
- Each step is a list item, so a step quoting a command keeps it on one line.
- The library's generator refuses a template whose `importFrom` holds a tool with no "Coming from" entry, and a `migrate` list that is empty or names a tool twice (unit tests beside the generator and the manifest).
- The `--from` line closes the section only when `fetch` is set: a tool read from a file export (no `fetch`) has no one-command start.

### Implementation References

- **Manifest**: the `migrate` block of `src/cli/commands/init/template-manifest.ts`.
- **The notes**: `src/cli/commands/init/template-product-md.ts` (the section, in the scaffold's `PRODUCT.md`), `src/cli/commands/init/template-migrate-section.ts`.

---

## Coverage Summary

| User Story                      | Title                        | Spec Count       | Status   |
| ------------------------------- | ---------------------------- | ---------------- | -------- |
| US-CLI-TEMPLATE-MIGRATE-SECTION | Read How to Bring My Data In | 5 + 1 regression | Complete |
