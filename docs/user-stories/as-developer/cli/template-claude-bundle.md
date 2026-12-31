# Per-Template Claude Code Bundle

> **Feature Area**: CLI - Template Claude Bundle
> **Schema**: N/A (static content)
> **E2E Specs**: `specs/cli/template-claude-bundle.spec.ts`

---

## Overview

Every project scaffolded with `sovrium init --template <slug>` gets a brief for AI tools written for that template's domain. The template does not check that file in: a template directory is config only (DEC-903), and `init` renders the brief from the template's `app.yaml` and `src/templates/<slug>/template.yaml` (DEC-901), followed by the shared body every scaffold carries. The agent guidance is not part of any template either: `init` writes the binary's agent skills beside the config, the same files `sovrium skills` writes — no second install step, no pairing table.

**The portable layout** (`CLI-COMMANDS-INIT-033`, `CLI-CLAUDE-BUNDLE-022..024`, DEC-1876, DEC-1877): the brief is `AGENTS.md`, read by every AI tool, and `CLAUDE.md` is a pointer that imports it. The skills are written to `.agents/skills/` and `.claude/skills/`, and `.mcp.json` connects the project to `sovrium mcp`. The brief is held to 2 KB, so the template's own prose beyond its heading and tagline (its sections, its "Coming from" steps, its glance) is in `PRODUCT.md`, the business brief. The criteria below read the brief as a client loads it (`AGENTS.md`, else `CLAUDE.md`), and the template's prose from the scaffold's notes, the brief followed by `PRODUCT.md`. The spec initialises every catalogue template into a temporary directory once, before its tests run, and reads each project there.

`CLI-CLAUDE-BUNDLE-009` holds the shared tail: every rendered brief carries the marker line `A [Sovrium](https://sovrium.com) application`, the template's preamble sits above it, and the raw bytes from that line to the end hash to one digest across every template.

`-005` admits the catalogue's optional `headless: true` (DEC-902) and requires `jobs` on every entry, the starter included (DEC-1970).

### Two documentation contexts

An agent reads the Sovrium documentation in one of two situations, and the brief names them in this order. **With a shell** — Claude Code, Cursor, Codex, a terminal — it runs `sovrium docs`, `sovrium docs search <words>` and `sovrium docs config <path>`, which print the manual of the exact version in the project. **Without a shell** — Claude Desktop connected through `sovrium mcp`, whose tools read, validate and write the config but serve no documentation — it cannot run those commands, so it reads the published copy through the `https://sovrium.com/llms.txt` index and the `.md` twin of each page, and compares that copy (which describes the latest release) with the version the binary or the MCP server reports.

The brief states a **precedence rule**: `sovrium docs` and `sovrium schema` describe the binary in the project, while the website describes the latest release, so the binary wins when they disagree.

### Guidance the skills carry

The guidance an agent cannot discover on its own lives in the binary's agent skills (see [skills.md](./commands/skills.md), `US-CLI-COMMANDS-SKILLS`), and each part has its own criterion there: where the documentation comes from (`CLI-COMMANDS-SKILLS-020`), the verification loop in a live browser with `--watch` (`-021`), an omitted field id is positional (`-022`), `sovrium mcp --project` (`-023`), the write loop in order (`-024`) and no unqualified read-only claim (`-025`). The ids `-008`, `-011`, `-013`, `-015`, `-016` and `-021` of this story are not used.

---

## US-CLI-TEMPLATE-CLAUDE-BUNDLE: Per-Template Claude Code Bundle

**As a** developer scaffolding a Sovrium project from a template,
**I want to** receive a brief written for that template (`AGENTS.md`, which `CLAUDE.md` imports), and the agent skills of my Sovrium version beside it,
**so that** Claude Code understands my project's conventions from the first run without me installing or wiring anything.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                  | Status |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| CLI-CLAUDE-BUNDLE-001          | Every project scaffolded with `sovrium init --template <slug>` carries a `CLAUDE.md` and a non-empty brief (`AGENTS.md`, which `CLAUDE.md` imports)                                                                                                                                                                                                                                                                                        | ✅     |
| CLI-CLAUDE-BUNDLE-002          | No template ships a `.claude/agents/` directory: agent guidance comes from `sovrium skills`, not from a checked-in agent file                                                                                                                                                                                                                                                                                                              | ✅     |
| CLI-CLAUDE-BUNDLE-003          | No template checks in `.claude/skills/` or `.agents/skills/`: the skills are written from the binary, never copied from a template tree                                                                                                                                                                                                                                                                                                    | ✅     |
| CLI-CLAUDE-BUNDLE-004          | Every template brief names `sovrium skills`, so a person who upgrades knows how to refresh the skills                                                                                                                                                                                                                                                                                                                                      | ✅     |
| CLI-CLAUDE-BUNDLE-005          | `src/templates/catalog.json` entries carry no `agent` key: exactly `name`, `description`, `category`, `topics` and `jobs` (a name and one sentence in English and in French, and an optional `need`), plus at most `headless: true` on a headless template, `ready: true` on one marked ready, and the optional `bringIn` (its import page's path), `archetype`, `importFrom`, `replaces` and `formerly` keys                              | ✅     |
| CLI-CLAUDE-BUNDLE-006          | Removal guard: no top-level `agents/` directory, and `sovrium agents`, `sovrium agents list` and `sovrium agents install` all exit non-zero                                                                                                                                                                                                                                                                                                | ✅     |
| CLI-CLAUDE-BUNDLE-007          | The template brief names `sovrium docs` first and the published corpus only for clients without a shell: the `https://sovrium.com/llms.txt` index, the `.md` twin of a docs page and a warning against `llms-full.txt` come after a line introducing the client that cannot run commands; a line with `sovrium schema` states that the binary wins when it and the website disagree, and no line tells the agent not to use `sovrium docs` | ✅     |
| CLI-CLAUDE-BUNDLE-009          | Every template brief contains the shared-part marker line, and the sha256 of the bytes from that marker to the end forms exactly one group                                                                                                                                                                                                                                                                                                 | ✅     |
| CLI-CLAUDE-BUNDLE-010          | Every field of every table shipped by every template declares an explicit `id`, so no scaffolded project starts with positional field identity                                                                                                                                                                                                                                                                                             | ✅     |
| CLI-CLAUDE-BUNDLE-012          | Every template brief tells the reader how to connect an AI client, in one line naming `sovrium mcp` and `--project` together                                                                                                                                                                                                                                                                                                               | ✅     |
| CLI-CLAUDE-BUNDLE-014          | Every template brief states that config writing is off until `MCP_CONFIG_WRITE=1`, so nobody reads the read-only description as the whole story                                                                                                                                                                                                                                                                                            | ✅     |
| CLI-CLAUDE-BUNDLE-017          | Every template scaffold carries a `PRODUCT.md` opening `# Product`, with Platform `web`, the Sovrium Stack line, the audience of its `template.yaml` under `## Users`, its tagline and intro under `## Product Purpose`, and each of its "at a glance" items under `## Capabilities and Constraints`                                                                                                                                       | ✅     |
| CLI-CLAUDE-BUNDLE-018          | The `DESIGN.md` that `sovrium design-system --format design-md` writes for every template has front matter decoding with the app's name, the generated marker and the eight sections in their fixed order, ending in the same Do's and Don'ts block in every template, and a `.impeccable/design.json` of schema version 2 written no earlier than it                                                                                      | ✅     |
| CLI-CLAUDE-BUNDLE-019          | That export, for a template whose design declares zones, writes one surface brief per zone under `.impeccable/surfaces/`, each stating the Mode inferred from its zone: the typeform's `product` zone reads `Mode: Operate` and its `public` zone `Mode: Persuade`                                                                                                                                                                         | ✅     |
| CLI-CLAUDE-BUNDLE-020          | Every template checks in under `src/templates/<slug>/` the `PRODUCT.md`, `DESIGN.md`, sidecar and surface briefs that the `design-system` export writes for it, byte for byte, and none of these records, committed or exported, carries an internal decision or story id or the private forge's host                                                                                                                                      | ✅     |
| CLI-CLAUDE-BUNDLE-022          | Every template scaffold carries no `DESIGN.md` and nothing under `.impeccable/`, and its `PRODUCT.md` opens `# Product` then the business-brief marker `<!-- sovrium:product-brief 1 -->`                                                                                                                                                                                                                                                  | ✅     |
| CLI-CLAUDE-BUNDLE-023          | Every template scaffold carries the portable set: an `AGENTS.md` naming the app, a `CLAUDE.md` under 200 bytes whose first line is `@AGENTS.md`, the same skills under `.agents/skills/` and `.claude/skills/`, and a `.mcp.json` whose one server `sovrium` runs `sovrium mcp --project .`                                                                                                                                                | ✅     |
| CLI-CLAUDE-BUNDLE-024          | Every template scaffold's `AGENTS.md` is at most 2048 bytes, and each extra section of its `template.yaml` is carried by its `PRODUCT.md` under the same heading                                                                                                                                                                                                                                                                           | ✅     |
| CLI-CLAUDE-BUNDLE-REGRESSION   | Complete per-template Claude bundle workflow passes regression test                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| CLI-CLAUDE-BUNDLE-REGRESSION-2 | Templates ship explicit field ids                                                                                                                                                                                                                                                                                                                                                                                                          | [ ]    |
| CLI-CLAUDE-BUNDLE-REGRESSION-3 | Every template `CLAUDE.md` tells a reader how to connect an AI over MCP                                                                                                                                                                                                                                                                                                                                                                    | ⏳     |
| CLI-CLAUDE-BUNDLE-REGRESSION-4 | Every template `CLAUDE.md` says how config writing is switched on                                                                                                                                                                                                                                                                                                                                                                          | ⏳     |
| CLI-CLAUDE-BUNDLE-REGRESSION-5 | No template carries agent files, and every template `CLAUDE.md` names `sovrium skills`                                                                                                                                                                                                                                                                                                                                                     | [ ]    |

### Explicit field ids are part of the bundle

A template is the first config a user owns, and what it demonstrates is what the AI
editing it will imitate. A field `id` is optional in `AppSchema` and filled in by array
position when omitted, so a table shipped without ids hands the project a **positional**
identity that the migration diff then reads as a rename cascade the moment a field is
inserted rather than appended — the full mechanism is in
[Config Validation](./config-validation.md) under "The `field-id-implicit` notice".

The templates **show** explicit ids, because an agent extends the pattern in front of it, and the skills **say** why (`CLI-COMMANDS-SKILLS-022`): the pattern alone does not tell an agent that a field added without an id is not "id-less" but "id = wherever it sits".

`CLI-CLAUDE-BUNDLE-010` is a structural read of the shipped YAML rather than one CLI run per template: it parses every table a template declares — the `config/tables/*.yaml` partials and any inline `tables:` array — and names the file and field of each entry missing an `id`.

### Config writing is off until it is switched on

The MCP config tools read by default and write only when the operator sets `MCP_CONFIG_WRITE=1` ([config MCP writes](./commands/mcp-config-write.md)). The brief is read by a **person** deciding whether to turn writing on, so it names the switch (`-014`) and how to connect a client (`-012`). The skills are read by the **agent** that holds the tools, so they give the loop in order: read the file, edit, write with the `expectedSha` it just read, check `_config_status`, write a correction if the app got worse.

### The design records of a template

A design agent asked to critique or polish a page reads two records first, `PRODUCT.md` and `DESIGN.md`. Each template checks its own in under `src/templates/<slug>/`, with the `.impeccable/design.json` sidecar and one surface brief per zone, as `sovrium design-system --format design-md` writes them, so a design agent run inside the template tree reads the template's own design rather than the nearest one up the tree (`-018` to `-020`). The records are public text: `-020` also refuses an internal decision or story id, or a private host name, anywhere in them.

A scaffold carries `PRODUCT.md`, opening with a neutral marker, and none of the design records (`-022`): the design agent is an optional resource (`sovrium add impeccable`).

### Implementation References

- Scaffolded brief: `generateAgentsMd` and `generateClaudePointer` in `src/cli/commands/init/portable-notes.ts`
- Template catalog: `src/templates/catalog.json`
- Design records: `PRODUCT.md` rendered by `renderProductMd` (`src/cli/commands/init/template-product-md.ts`), `DESIGN.md` and its sidecar by the `--format design-md` export (`src/cli/commands/design-system/design-md.ts`)
- Template resolution: the embedded catalogue, read by `readEmbeddedTemplateCatalog` in `src/cli/commands/templates-catalog.ts`
- Field-id auto-generation: `autoGenerateFieldIds` in `src/domain/models/app/tables/fields/field.ts`
- Rename diff that consumes those ids: `src/infrastructure/database/schema-migration/rename-detection.ts`
- E2E spec: `specs/cli/template-claude-bundle.spec.ts`

---

## Coverage Summary

| User Story                    | Title                           | Spec Count             | Status  |
| ----------------------------- | ------------------------------- | ---------------------- | ------- |
| US-CLI-TEMPLATE-CLAUDE-BUNDLE | Per-Template Claude Code Bundle | 18 + 5 regressions     | Partial |
| **Total**                     |                                 | **18 + 5 regressions** |         |
