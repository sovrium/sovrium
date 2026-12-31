# Retool Workflows facts for the automation import (2026-10-19)

Retrieved 2026-10-19.

Read from docs.retool.com (Markdown versions), the Retool API OpenAPI document
(`https://api.retool.com/api/v2/spec`, `info.version` 4.78.0), community.retool.com, and an
"Export to JSON" file published by Retool's own GitHub organisation (`tryretool`). The classic-app
formats (ToolScript, the app JSON export) are the pages programme's and are NOT restated here:
see [`../../../design-system-adapters/retool/classic-2026-10-19/facts.md`](../../../design-system-adapters/retool/classic-2026-10-19/facts.md).

## a. The export file

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| a1 | A workflow exports from the Workflows landing page or the workflow IDE (`•••`, **Export to JSON**); the browser downloads one JSON file; **Import** / **Import from JSON** reads it back | VERIFIED | https://docs.retool.com/workflows/guides/import-and-export |
| a2 | "The JSON export of a workflow contains its blocks, queries, etc."; resources are not included and must be recreated in another organisation | VERIFIED | https://docs.retool.com/workflows/guides/import-and-export |
| a3 | No Retool page documents the export's JSON schema | VERIFIED | https://docs.retool.com/workflows/guides/import-and-export (the whole page); https://docs.retool.com/llms.txt searched for workflow JSON, 2026-10-19 |
| a4 | Top-level keys of an export: `name, description, organizationId, isEnabled, crontab, timezone, blockData, templateData, triggerWebhooks, customLibraries, createdBy, protected` | VERIFIED | https://github.com/tryretool/bookstore_sample_app/blob/e21d8620074a71583966a8a915898035dcaac8b5/retool_workflow_bookstore_database.json (Retool's own organisation, 2023-03-24) |
| a5 | Newer exports add `setupScripts` (`{ python: { codeString }, javascript: { codeString } }`), `subflows`, `type: "workflow"`, `iconName`, `iconColor`, `private`, `hasProtectedTriggers`, `protectedTriggers`, `readme`, `concurrentLimit`, `codeExecutorMemoryLimitMbs` after the a4 keys | VERIFIED | `samples/workflow-export.real.json` (captured 2026-10-20) |
| a6 | `blockData[]` holds the graph and canvas: each block `{ uuid, pluginId (the block name), blockType, editorType, resourceName, top, left, isMinimized, environment, options?, comment?, incomingOnSuccessEdges: [<uuid>] }` | VERIFIED | https://github.com/tryretool/bookstore_sample_app/blob/e21d8620074a71583966a8a915898035dcaac8b5/retool_workflow_bookstore_database.json |
| a7 | Edges are stored on the TARGET: `incomingOnSuccessEdges` lists the uuids of the blocks that feed it | VERIFIED | https://github.com/tryretool/bookstore_sample_app/blob/e21d8620074a71583966a8a915898035dcaac8b5/retool_workflow_bookstore_database.json (a linear chain of six SQL blocks after the trigger) |
| a8 | `blockType` values: `schedule` and `default` | VERIFIED | https://github.com/tryretool/bookstore_sample_app/blob/e21d8620074a71583966a8a915898035dcaac8b5/retool_workflow_bookstore_database.json |
| a9 | Further `blockType` values: `webhook`, `code`, `conditional` (Branch), `webhookReturn` (Response, `options.body`, `options.status`); `editorType` values `JavascriptQuery`, `PythonQuery`, `SqlQueryUnified`, `RESTQuery`, `WorkflowRun`, `RetoolAIQuery` | UNVERIFIED | third-party only: the exports under https://github.com/civitai/civitai/tree/HEAD/docs/moderator-app/retool-exports/raw, https://github.com/jlooker/Retool_Trainings_and_Templates, https://github.com/aboutsecurity/rsac2025/tree/HEAD/retool_workflow |
| a10 | A Branch is `blockType: "conditional"` with `options.conditions[] { id, type: "if" or "else", statement, outgoingPortId }` and `outgoingPorts[] { id, name: "0", "1"..., type: "conditional" }`; its `template.query` is GENERATED JS (`if (<statement>) { executePathAtMostOnce('0') } else { executePathAtMostOnce('1') }`), so the statement lives in two places | VERIFIED | `samples/workflow-export.real.json` (block branch1) |
| a11 | The schedule trigger is a `blockType: "schedule"` block with `options { crontab, timezone, scheduleType }`, mirrored by top-level `crontab` and `timezone` | VERIFIED | https://github.com/tryretool/bookstore_sample_app/blob/e21d8620074a71583966a8a915898035dcaac8b5/retool_workflow_bookstore_database.json |
| a12 | Enabling the webhook trigger turns the start block into `blockType: "webhook"`, `resourceName: "webhook"` and lists `triggerWebhooks[] { name: "startTrigger", uuid: "startTrigger", headers: "{}", inputSchema: { properties: [] }, useHeaderApiKey, exampleInputJSON, examplePathParams }`; a draft export keeps `isEnabled: false` | VERIFIED | `samples/workflow-export.real.json` |
| a12b | A code block carries `dimensions { width, height }`; the start block has `options: {}`; the first block's `incomingOnSuccessEdges` is `[]` | VERIFIED | `samples/workflow-export.real.json` |
| a13 | `customLibraries[] { libraryName, version, language, variable, codeString }` lists JS (and Python) packages the code blocks `require` | VERIFIED | https://github.com/tryretool/bookstore_sample_app/blob/e21d8620074a71583966a8a915898035dcaac8b5/retool_workflow_bookstore_database.json (lodash 4.17.21 and others) |

## b. templateData (the block bodies)

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| b1 | `templateData` is a STRING holding Transit-JSON (Cognitect Transit), not plain JSON: tags `~#iR` (record), `~#iOM` (ordered map), `~#iL` (list), `"^ "` map-as-array markers and `^N` cache references | VERIFIED | https://github.com/tryretool/bookstore_sample_app/blob/e21d8620074a71583966a8a915898035dcaac8b5/retool_workflow_bookstore_database.json (tags read from `templateData`) |
| b2 | It decodes to an `appTemplate` record whose `plugins` ordered map is keyed by block name (`pluginId`); each value is a `pluginTemplate` record `{ id, type: "datasource", subtype (the editorType), namespace, resourceName, resourceDisplayName, template }` | VERIFIED | https://github.com/tryretool/bookstore_sample_app/blob/e21d8620074a71583966a8a915898035dcaac8b5/retool_workflow_bookstore_database.json |
| b3 | The block's code or SQL text is `template.query` (e.g. the SQL `CREATE TABLE sample_books ...`); `template` also carries UI state (`runWhenModelUpdates`, `showFailureToaster`, `errorTransformer`, `enableTransformer` ...) | VERIFIED | https://github.com/tryretool/bookstore_sample_app/blob/e21d8620074a71583966a8a915898035dcaac8b5/retool_workflow_bookstore_database.json |
| b3b | `appTemplate.version` in a 2026-10 export is `"4.78.0"`; a code block's language is the plugin `subtype` (`JavascriptQuery`) while `template.editorMode` reads `"sql"` even for JavaScript, so it must not pick the language | VERIFIED | `samples/workflow-export.real.json` |
| b4 | The template keys a REST block uses for method, URL, headers and body | UNVERIFIED | not present in the official file (SQL only); `samples/workflow-export.synthetic.json` uses `query`, `type`, `bodyType`, `body` as placeholders |
| b5 | A real export's `templateData` uses the Transit write cache throughout: keys and tags repeat as `^0`, `^1`, `^A`, `^16`...`^1J` references, timestamps are `~m<epoch ms>`, maps are `["^ ", k, v, ...]` and template maps `["~#iM", [k, v, ...]]`; an adapter needs a real Transit reader | VERIFIED | `samples/workflow-export.real.json` and https://github.com/cognitect/transit-format |

## c. Read API (the ⚠ "the API cannot read definitions" row)

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| c1 | The Retool API is at `https://<instance>/api/v2`, Bearer token (`Authorization: Bearer <token>`) with per-token scopes; Business and Enterprise plans only | VERIFIED | https://docs.retool.com/org-users/concepts/retool-api.md |
| c2 | `GET /api/v2/workflows` (scope `workflows:read`) lists workflows; params `name_contains`, `folder_id`, `limit` (1 to 100, all items when absent), `next_token`; response `{ success, data[], total_count, next_token, has_more }` | VERIFIED | https://api.retool.com/api/v2/spec |
| c3 | `GET /api/v2/workflows/{workflowId}` returns only `{ id, name, description, crontab, timezone, is_enabled, folder_id, protected, created_by, created_at, updated_at, code_executor_memory_limit_mbs, run_as_group }` | VERIFIED | https://api.retool.com/api/v2/spec |
| c4 | The Retool API cannot read a workflow's definition: no block, query, edge or trigger field in any workflow response | VERIFIED | https://api.retool.com/api/v2/spec; https://community.retool.com/t/how-to-get-workflow-definition-from-retool-api/61087 (2025-08-17, `blockData` and `templateData` absent from Get a workflow) |
| c5 | A metadata-only listing is useless for the import (no graph), so this folder has no `fake` block | VERIFIED | https://api.retool.com/api/v2/spec (row c3) |
| c6 | Retool API rate limits | UNVERIFIED | not stated in https://api.retool.com/api/v2/spec `info.description` nor at https://docs.retool.com/org-users/concepts/retool-api.md; moot while c4 holds |

## d. Source Control

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| d1 | Protected workflows live in the Source Control repository under `workflows/<workflow>`, with release artefacts at `dist/workflows/<workflow-uuid>/<release-version>.zip` and per-instance `manifests/<instance>.yaml` | VERIFIED | https://docs.retool.com/source-control/guides/multi-instance-releases/classic-apps-workflows.md |
| d2 | The file layout inside `workflows/<workflow>` and inside a release ZIP | UNVERIFIED | not documented at https://docs.retool.com/source-control/guides/protect/workflows.md nor the page above; ToolScript is documented for apps only (https://docs.retool.com/source-control/concepts/toolscript.md) |

## e. Licence and terms

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| e1 | The customer owns its Custom Apps; no clause found forbidding parsing an export | VERIFIED | [`../../../design-system-adapters/retool/classic-2026-10-19/facts.md`](../../../design-system-adapters/retool/classic-2026-10-19/facts.md) rows d1 and d3 (same terms) |
| e2 | The official sample file a4 to b3 rest on carries no licence; it is cited, not copied | VERIFIED | https://github.com/tryretool/bookstore_sample_app (no LICENSE file, GitHub reports none) |

## Verdict for the plan

- **File only, as planned.** The ⚠ row holds: the Retool API lists and reads workflow METADATA
  but never the definition (c2 to c4), so the import reads the "Export to JSON" file and nothing
  else; no `fake` block.
- **The format is undocumented but readable.** The graph is `blockData` (edges on the target,
  a7), the code is inside a Transit-encoded `templateData` string (b1 to b3). The adapter needs a
  Transit reader WITH the cache (b5); budget it, it is the main cost.
- **Branch, webhook, Response, Python and REST shapes rest on third-party files only** (a9, a10,
  a12, b4). Before writing the adapter, pin a real export from a sandbox workflow that has a
  webhook trigger, a Branch with if / else-if / else, a Loop, JS and Python code blocks, a REST
  and a SQL resource query, a Workflow block and a Response block.
- JS and Python blocks become disabled TS code-step TODOs (the plan's rule); resource queries
  keep their SQL or request text and are reported because resources are not exported (a2).
- **Defer** Source Control repositories (d2) until their layout is pinned from a real repo.
