# Airtable Interfaces as a page-import source: DEFERRED (not feasible offline), 2026-10-19

Authored 2026-10-19, narrowed 2026-10-20 (fact b is REST-only; fact d added). This folder pins no
Airtable file because none exists to pin: it records why the Interfaces import is deferred, so the
decision does not have to be re-researched. The rule the import obeys: the CLI stays offline and
reads only a file the user exported; it never calls the Airtable API, REST or MCP.

| # | Fact | Verdict | Where |
| --- | --- | --- | --- |
| a | Airtable offers a FILE export of an Interface's layout (pages, elements, record list / record review / dashboard layouts) | UNVERIFIED — none found | no export is described in Airtable's support pages found by search (2026-10-19: "Airtable interface layout: Form", "Legacy Interface Designer functionality", "Adding and removing elements in interfaces", all on support.airtable.com); they describe duplicating pages and elements INSIDE Airtable only. A third-party post (noloco.io) says interfaces cannot even be duplicated across bases; not confirmed by Airtable |
| b | The public REST Web API exposes interface layouts | DISPROVED for the REST metadata API only (see d) | https://airtable.com/developers/web/api/get-base-schema (read 2026-10-19): `GET https://api.airtable.com/v0/meta/bases/{baseId}/tables` returns `tables` with their `fields` and `views`; the page names no interface, page or element object. This says nothing about Airtable's other API surface, the MCP server (d) |
| c1 | A user can download a view as CSV | PARTIAL | grid views only, per third-party guides (thebricks.com, breeze.pm); the Airtable support page itself was not read. Data, not layout |
| c2 | A base-schema JSON (tables, fields, views) | VERIFIED, but only through the API | b above: producing it needs an API call, which the offline CLI may not make. A user running it themselves and handing the file over is possible, and would be a TABLES/FIELDS import, not pages |
| d | Airtable's official MCP server exposes Interface pages | VERIFIED that the tools exist; their output is UNVERIFIED | https://airtable.com/developers/agents/mcp/tools (read 2026-10-20 via the import-sources contract): `list_pages_for_base` lists a base's interface pages, and `get_form_schema` describes "the layout of a form: its sections, fields, required fields, and visibility conditions" for an interface form page. No output schema is published for either tool, so the shape a converter would read is unknown until a real capture is pinned. Cross-checked with `scripts/baselines/import-sources/airtable/2026-10-19/facts.md` rows f9 and f10 (the migration programme's Web API contract) |

## Conclusion

**Pages from Airtable Interfaces: not feasible offline → DEFERRED.** No file export carries the
layout (a), and the REST metadata API does not describe Interfaces (b). The nearest REST artefacts
are data (c1) or a schema obtained through the API (c2), both outside the pages scope.

**The MCP server (d) does not lift the deferral.** It is an API, not an export file: ADR-022 A14's
page bound 1 keeps every page input to an export file the operator downloaded and never uses the
migration's network seam (`fetch`) for pages, so a page converter may not call `list_pages_for_base`
or `get_form_schema` however complete their output turns out to be. Its outputs are also
unpublished, so there is no contract to write an adapter against. The deferral therefore rests on
A14 page bound 1, not on the absence of any API.

Re-open only if Airtable publishes an interface **export file**, recorded as a new folder here; a
page source reached through the MCP server would first need an amendment to A14 page bound 1, and
then a pinned capture of the tools' real output.
