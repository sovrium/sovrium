# Notion automations: is any readable surface there?

Retrieved 2026-10-19.

Searched: the full developer reference (https://developers.notion.com/llms-full.txt, grepped for
"automation" and "button"), the API changelog from September 2023 to 2026-10
(https://developers.notion.com/page/changelog), the Notion MCP supported-tools page, the CLI
command reference, the webhook event list, the compliance (audit log, SIEM) event lists, and the
help-center articles on database automations and webhook actions. The table facts these build on
are in [`../../notion/2025-09-03/facts.md`](../../notion/2025-09-03/facts.md).

## a. The REST API and its siblings

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| a1 | The REST API has an endpoint that lists or reads database automations | DISPROVED | no such endpoint in the reference index https://developers.notion.com/llms.txt; every "automation" hit in https://developers.notion.com/llms-full.txt is a side note (automations still run after a silent write; webhook-action version banner; compliance event names) |
| a2 | The 2023-09 to 2026-10 changelog announces any automation read endpoint | DISPROVED | https://developers.notion.com/page/changelog (two mentions of automations, both "still run as usual" notes) |
| a3 | The Button property's schema is an empty `button: {}` and the API "does not expose button actions or let you press a button" | VERIFIED | https://developers.notion.com/reference/property-object (Button); sample `samples/data-source-button-property.synthetic.json` |
| a4 | A Button page value and property item are also `button: {}` | VERIFIED | https://developers.notion.com/reference/page-property-values (Button) |
| a5 | A button BLOCK on a page is returned as `type: "unsupported"` with `unsupported.block_type: "button"` (the doc lists `form`, `button`, `drive` as example values) | VERIFIED | https://developers.notion.com/reference/block (Unsupported); sample `samples/unsupported-button-block.synthetic.json` |
| a6 | Connection webhook events cover pages, databases, data sources and comments only; none fires on an automation being created, edited or run | VERIFIED | https://developers.notion.com/reference/webhooks-events-delivery |
| a7 | Notion MCP has a tool that reads automations | DISPROVED | https://developers.notion.com/guides/mcp/mcp-supported-tools (no tool mentions automations or buttons) |
| a8 | The Notion CLI (`ntn`) reads automations | DISPROVED | https://developers.notion.com/cli/reference/commands: its commands manage Workers (code-defined syncs, tools, webhooks) and auth, not UI automations |
| a9 | Workers are a different thing: code an integrator deploys, not the user's in-app automations, so nothing there migrates | VERIFIED | https://developers.notion.com/workers/get-started/overview |

## b. Exports, logs and the webhook action

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| b1 | The Markdown & CSV or HTML export carries automations or button configurations | UNVERIFIED | the export article read by the pages programme names no automation content: [pages facts a1 to a4](../../../design-system-adapters/notion/2026-10-19/facts.md); the database-automations help article says nothing about export or duplication: https://www.notion.com/help/database-automations |
| b2 | Enterprise audit log records "Automation created", "Automation deleted", "Automation edited" page events (existence only, no definition) | VERIFIED | https://developers.notion.com/compliance/audit-log-events |
| b3 | SIEM streams `page.button_automation_created`, `page.button_automation_updated` and `page.recurrence_automation_created/updated/deleted` (existence only) | VERIFIED | https://developers.notion.com/compliance/siem-events |
| b4 | Automation triggers are "Page added", "Property edited" and "Every {frequency}"; actions include Edit property, Add page to, Send webhook, Send Slack notification to, Send notification to, Send mail to, Edit pages in, Define variables | VERIFIED | https://www.notion.com/help/database-automations |
| b5 | Database automations need a paid plan (Free: Slack notification automations only) | VERIFIED | https://www.notion.com/help/database-automations |
| b6 | The "Send webhook" action POSTs chosen page properties to a URL, with optional custom headers; Notion publishes no payload schema and says the payload cannot be previewed | VERIFIED | https://www.notion.com/help/webhook-actions |
| b7 | The "Send webhook" payload includes the automation's own definition (trigger, conditions) | UNVERIFIED | https://www.notion.com/help/webhook-actions does not say; even if it did, it reveals one firing, not a readable configuration |
| b8 | Webhook actions are versioned with the API (`2025-09-03` or `2026-03-11`, chosen in the automation editor) | VERIFIED | https://developers.notion.com/guides/get-started/upgrade-guide-2026-03-11 (Database automation webhooks) |

## Verdict for the plan

**Not importable; report it.** No Notion API, MCP tool, CLI command, export or log returns an
automation's trigger, conditions or actions (a1, a2, a7, a8, b1). What IS visible is presence: a
Button property in the data source schema (a3) and a button block on a page (a5). The Notion
fetcher should list each Button property, and each `unsupported` block whose `block_type` is
`button`, under "Notion automations: present, not readable; recreate by hand" in the report, and
the report should add one line saying database automations themselves are invisible to the API
(only an Enterprise audit log shows they exist, b2). No fetch route, no `fake` block, no adapter.
Re-open only if Notion publishes an automations endpoint or MCP tool; that would be a new folder.
