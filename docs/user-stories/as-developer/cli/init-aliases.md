# Old template names

> **Feature Area**: CLI — the old names of the templates: the retired ones, which are refused, and the former names of a renamed template, which still open it
> **Schema**: `src/cli/commands/templates-catalog.ts` (the `replaces` key of a catalogue entry, informational; the `formerly` key, a former name still accepted)
> **E2E Specs**: `specs/cli/init-aliases.spec.ts`
> **Decision**: DEC-1274 (the tool-alternative template catalog), point 3; DEC-1749 (the aliases last until 0.50); DEC-1760 (the end of the alias period, and what `replaces` means from then on); DEC-1909 (the tool templates renamed `<tool>-alternative`, and `formerly`); DEC-2071 (a template is named for its job); DEC-2130 (when a former name stops)
> **Siblings**: [init](./init-command.md), [`--no-demo`](./init-no-demo.md), [`sovrium templates`](./templates-command.md)
> **Status**: `[x]` Complete — 6 of 6 criteria green

---

## Overview

Template names are written in tutorials, scripts, the README of projects and the desktop app's history. Twenty names of an earlier catalog (`blog`, `helpdesk`, `company-os`…) are retired (DEC-1274): a retired name is an unknown template like any other: `sovrium init <dir> --template blog` exits 1, prints the list of templates and writes nothing. Its old repository address (`sovrium/blog-template`, bare, `gh:` or as a GitHub URL) is an ordinary GitHub reference, fetched like any other, and fails because the repository no longer exists.

The old repository address of a template that still ships keeps working: the per-template repositories are retired, so `sovrium/hello-world-template` scaffolds the bundled `hello-world` template with no download and prints a hint to use `--template hello-world`.

A retired name can become a template's name again, since a template is named for its job (DEC-2071). It then leaves the `replaces` list that held it, `--template` opens the template, and so does its old repository address. `inventory` and `crm` are such names.

Each template's `replaces` key keeps the retired names it took over from, and `sovrium templates --json` lists it. It is information for a developer holding an old name, never a name `init` accepts. When a template that does the retired one's job ships later, the name moves to its list: `content-calendar` is in `social-media`'s, and it is refused like the others.

### Former names of a renamed template

A former name is **renamed, not retired**: it sits in its template's `formerly` list, and `sovrium init <dir> --template airtable` scaffolds `crm` and prints on stderr that the old name is now the new one, and to pass `--template crm`. Its old repository address (`sovrium/airtable-template`) opens the renamed template the same way, with no download.

A template renamed twice has two former names (its tool's, then `<tool>-alternative`, DEC-1909, before the name of its job, DEC-2071), and a template that two others were merged into has the names of both. `inventory`, for example, opens from `baserow` and from `baserow-alternative`.

Former names keep working until the job names ship, then for that one release, and all stop together at the minor release after it (DEC-2130). The notice says so: the old name stops working at the next minor release.

`sovrium templates` lists only the current names. `formerly` is read from the embedded catalogue and is not published in `sovrium templates --json`.

### The old names, template by template

| Template         | Former names, still accepted (`formerly`)                                | Retired names, refused (`replaces`)             |
| ---------------- | ------------------------------------------------------------------------ | ----------------------------------------------- |
| crm              | airtable, airtable-alternative                                           | —                                               |
| social-media     | —                                                                        | content-calendar                                |
| inventory        | baserow, baserow-alternative                                             | —                                               |
| expenses         | google-sheets, google-sheets-alternative                                 | —                                               |
| equipment-loans  | zite, zite-alternative                                                   | assets                                          |
| survey           | typeform, typeform-alternative                                           | —                                               |
| registrations    | google-forms, google-forms-alternative, tally, tally-alternative         | events                                          |
| client-intake    | jotform, jotform-alternative                                             | helpdesk, people                                |
| hiring           | fillout, fillout-alternative                                             | —                                               |
| staff-requests   | microsoft-forms, microsoft-forms-alternative                             | —                                               |
| automations      | zapier, zapier-alternative, make, make-alternative, n8n, n8n-alternative | automation-recipes                              |
| projects         | notion, notion-alternative                                               | docs-site, knowledge-base, intranet, mcp-server |
| website          | webflow, webflow-alternative                                             | landing-page, marketing-site, blog              |
| backend          | supabase, supabase-alternative                                           | api-only                                        |
| order-management | retool, retool-alternative                                               | app-starter, company-os                         |

## US-CLI-INIT-ALIASES: Find the Template That Took Over an Old Name

**As a** developer following a tutorial or a script written before the catalog changed,
**I want to** be told plainly that an old template name no longer exists, and to find the template that took it over,
**so that** a stale command fails clearly instead of silently scaffolding something I did not name, and I can fix it in one step.

### Configuration

```bash
# A retired name is an unknown template: exit 1, with the list
sovrium init my-site --template blog

# Which template took over which old names
sovrium templates --json | jq '.templates[] | {slug, replaces}'

# A former name scaffolds the renamed template, with a notice
sovrium init my-stock --template baserow

# The old address of a live template still opens it, with no download
sovrium init my-app --template sovrium/hello-world-template
```

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                                                                                                            | Status |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-INIT-ALIASES-001        | `init <dir> --template <retired name>` exits 1 as an unknown template, lists the current templates and writes nothing, without a download; the old `sovrium/<retired name>-template` address is fetched as a GitHub reference and fails as not found | ✅     |
| CLI-INIT-ALIASES-002        | No retired name is listed by `sovrium templates`, in text or in `--json`, nor among the names an unknown `--template` lists; each one sits in exactly one template's `replaces`                                                                      | ✅     |
| CLI-INIT-ALIASES-003        | `init --template sovrium/<name>-template` for a template that still ships (the starter's included), in each accepted form, scaffolds the bundled template with no download, says to use `--template <slug>`, and names no repository                 | ✅     |
| CLI-INIT-ALIASES-004        | `init <dir> --template <former name>` (`airtable`) exits 0 with the renamed template's tree (`crm`), and stderr names both, says to use `--template <current name>`, and says the old name stops working at the next minor release                   | ✅     |
| CLI-INIT-ALIASES-005        | `sovrium templates`, in text and in `--json`, and an unknown `--template` list every current name and no former one; each former name sits in the `formerly` list of exactly the template it was renamed to, and in no `replaces`                    | ✅     |
| CLI-INIT-ALIASES-006        | `init --template sovrium/<former name>-template`, in each accepted form, scaffolds the renamed template with no download and says to use `--template <current name>`                                                                                 | ✅     |
| CLI-INIT-ALIASES-REGRESSION | A developer passing a retired template name is shown the current list, and a template that still ships opens from its old address                                                                                                                    | ✅     |

### Implementation Notes

- `init` resolves `--template` against the catalogue's live slugs, then against its `formerly` lists (DEC-1909); it never reads `replaces`.
- A `formerly` name is never a live slug and never in a `replaces` list.
- A former name beside `init --from <tool>:<source>` is specified in [`init-from-source.md`](./init-from-source.md) (`CLI-INIT-FROM-009`): that road reads the same lists.
- `replaces` stays in the catalogue and in `sovrium templates --json` as information (DEC-1760). Removing it would change a published JSON output, which takes a deprecation first (ADR-039).
- Every former name ends at the minor release after the one that brings the job names (DEC-2130): it then moves from `formerly` to `replaces`. The notice names no version: it is printed by the release that starts the period.
- The spec holds the table above as one row per template (`OLD_NAMES`): a rename or a merge is a change to one row there and one row here.

### Implementation References

- **Catalogue**: `src/cli/commands/templates-catalog.ts` (`replaces`, `formerly`), `src/templates/catalog.json`, `scripts/build/template-sources/README.md` (the overlay keys and the generator's refusals).
- **Command**: `src/cli/commands/init/from-template.ts` (the name `--template` resolves), `src/cli/commands/init/template-aliases.ts` (old repository addresses), `src/cli/commands/init/remote-template.ts`.
- **Listing**: `src/cli/commands/templates-render.ts`.

---

## Coverage Summary

| User Story          | Title                                        | Spec Count           | Status   |
| ------------------- | -------------------------------------------- | -------------------- | -------- |
| US-CLI-INIT-ALIASES | Find the Template That Took Over an Old Name | 6 + 1 regression     | Complete |
| **Total**           |                                              | **6 + 1 regression** |          |
