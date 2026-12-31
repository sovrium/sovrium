# Retool Workflows: the "Export to JSON" file

Pins the file `sovrium import` reads to bring Retool Workflows in as Sovrium automations.

- **Kind**: automations.
- **Fetch surface**: file only. The Retool API (`https://<instance>/api/v2`, Bearer token,
  Business and Enterprise) lists and reads workflow METADATA (`GET /workflows`,
  `GET /workflows/{workflowId}`) but never blocks, code or edges, so there is nothing to fetch and
  no `fake` block.
- **Offline input**: the workflow IDE's or landing page's `•••` > **Export to JSON** file.
- **What a workflow is**: `blockData[]` (blocks with `blockType`, `editorType`, canvas position,
  and edges stored on the target as `incomingOnSuccessEdges`; Branch ports as
  `outgoingPorts`/`incomingPorts`) plus `templateData`, a Transit-JSON string whose `plugins` map
  holds each block's code or SQL in `template.query`.

Files:

- `facts.md`: export, block, Transit, API and Source Control facts with verdicts.
- `samples/workflow-export.synthetic.json`: webhook trigger, JS and Python code, a Branch with two
  ports, a SQL and a REST query, and a Response block, in the export's shape.

Real capture (2026-10-20): `samples/workflow-export.real.json`, an Export to JSON of a sandbox
workflow (webhook trigger, JavaScript block, Branch). The synthetic export stays: the import specs
read it, and it also covers REST, SQL and loop blocks.

Page contracts: [`../../../design-system-adapters/retool/classic-2026-10-19/`](../../../design-system-adapters/retool/classic-2026-10-19/facts.md)
(classic apps: ToolScript ZIP and app JSON export; the same terms of service).
