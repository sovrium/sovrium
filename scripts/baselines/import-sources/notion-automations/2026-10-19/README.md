# Notion automations: probe for a readable surface (retrieved 2026-10-19)

A PROBE, not a contract. It records whether any API, export or file lets `sovrium import` read
Notion's database automations, buttons (page buttons and the database Button property) or their
"Send webhook" actions, so the question is not re-researched.

**Kind served:** automations.

**Fetch surface:** none. No REST endpoint, MCP tool, CLI command or export returns an automation's
trigger, conditions or actions (`facts.md` sections a and b). The only traces are an empty
`button: {}` property in a data source schema, an `unsupported` block with `block_type: "button"`,
and Enterprise audit-log / SIEM events saying an automation was created or edited (no definition).

**Verdict:** not importable. The importer detects Button properties (and button blocks on pages),
lists them in the report as "Notion automation present, not readable through any Notion API:
recreate by hand", and imports nothing for them.

Files: `facts.md`; `samples/` holds only what IS visible: a data source with a Button property and
the unsupported-block shape a page button returns. No `fake` block: there is no route to serve.

**Page contracts:** [`../../../design-system-adapters/notion/2026-10-19/`](../../../design-system-adapters/notion/2026-10-19/facts.md)
(Notion pages). The tables contract is [`../../notion/2025-09-03/`](../../notion/2025-09-03/facts.md).
