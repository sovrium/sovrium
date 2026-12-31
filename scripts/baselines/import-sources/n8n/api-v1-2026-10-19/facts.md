# n8n facts for the automation import, public API v1 (2026-10-19)

Retrieved 2026-10-19.

Read from the n8n source at commit `f73dc337f8dc61a4fd44aebe41c55faafe4f53a4` (master,
2026-10-19; latest release `n8n@2.43.8`) and docs.n8n.io. The OpenAPI path files are generated
from the controllers (`*.generated.yml`), so "the OpenAPI" below means those files. Each
row names the file it was read in; no n8n source is copied here, its licence not allowing it.

## a. Fetch surface and auth

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| a1 | The public API lives at `<instance>/api/v1`: `https://<name>.app.n8n.cloud/api/v1` on Cloud, `https://<your-instance-url>/api/v1` self-hosted | VERIFIED | https://docs.n8n.io/api/authentication/ |
| a2 | Auth is an API key in the `X-N8N-API-KEY` header (security scheme `ApiKeyAuth`, `in: header`) | VERIFIED | https://docs.n8n.io/api/authentication/ and https://github.com/n8n-io/n8n/tree/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4 (openapi.yml) |
| a3 | The API is not available during the Cloud free trial (the trial instance's Settings > n8n API shows "Upgrade to use API" instead of a key form, observed 2026-10-20 on 2.43.8); scoped keys are Enterprise only, other keys have full access | VERIFIED | https://docs.n8n.io/api/authentication/ |
| a4 | A self-hosted instance can switch the API off (`N8N_PUBLIC_API_DISABLED`) and move its path (`N8N_PUBLIC_API_ENDPOINT`, default `api`) | VERIFIED | https://github.com/n8n-io/n8n/tree/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4 (public-api.config.ts) |
| a5 | `GET /api/v1/workflows` lists workflows; query params `offset`, `limit`, `cursor`, `active`, `tags`, `name`, `projectId`, `excludePinnedData`, `includeParentFolder`; scope `workflow:list` | VERIFIED | https://github.com/n8n-io/n8n/blob/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4/packages/cli/src/public-api/v1/handlers/workflows/spec/paths/getWorkflows.generated.yml |
| a6 | `GET /api/v1/workflows/{id}` returns one workflow object (no envelope); params `workflowId`, `excludePinnedData`; 401, 403, 404 errors | VERIFIED | https://github.com/n8n-io/n8n/blob/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4/packages/cli/src/public-api/v1/handlers/workflows/spec/paths/getWorkflow.generated.yml |
| a7 | The list response already carries full `nodes` and `connections` per workflow, so `GET /workflows` alone is enough for a fetch (the per-id call is optional) | VERIFIED | https://github.com/n8n-io/n8n/blob/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4/packages/cli/src/public-api/v1/handlers/workflows/spec/paths/getWorkflows.generated.yml, `data[].nodes`, `data[].connections` |
| a8 | Credentials are referenced on nodes by `{ <credentialType>: { id, name } }`; the workflow carries no secret values | VERIFIED | https://github.com/n8n-io/n8n/blob/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4/packages/cli/src/public-api/v1/handlers/workflows/spec/paths/getWorkflow.generated.yml `credentials` example; https://github.com/n8n-io/n8n/blob/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4/packages/nodes-base/nodes/HttpRequest/test/node/workflow.post.json |

## b. Pagination

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| b1 | List response is `{ "data": [...], "nextCursor": "..." }` | VERIFIED | https://docs.n8n.io/api/pagination/ and https://github.com/n8n-io/n8n/blob/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4/packages/cli/src/public-api/v1/handlers/workflows/spec/paths/getWorkflows.generated.yml |
| b2 | `limit` defaults to 100, maximum 250 | VERIFIED | https://docs.n8n.io/api/pagination/ and https://github.com/n8n-io/n8n/tree/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4 (limit.yml) |
| b3 | The next page is requested with `cursor=<nextCursor>`; the cursor is base64 of JSON `{"limit":N,"offset":M}` (opaque to clients) | VERIFIED | https://docs.n8n.io/api/pagination/ and https://github.com/n8n-io/n8n/tree/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4 (pagination.service.ts) |
| b4 | On the last page `nextCursor` is `null` (not omitted) | VERIFIED | https://github.com/n8n-io/n8n/tree/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4 (`encodeOffSetPagination` returns null) |
| b5 | An invalid cursor answers 400 `An invalid cursor was provided` | VERIFIED | https://github.com/n8n-io/n8n/blob/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4/packages/cli/src/public-api/v1/shared/services/pagination.service.ts |

## c. Rate limits

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| c1 | The public API rate limiter is OFF by default (`N8N_PUBLIC_API_RATE_LIMIT_ENABLED=false`); when on, defaults are 600 reads per endpoint and 1200 reads across endpoints per 60 s | VERIFIED | https://github.com/n8n-io/n8n/tree/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4 (public-api.config.ts) |
| c2 | Over the limit: status 429, body `{"message":"Too many requests"}`, a `Retry-After` header in seconds, plus `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`; no lockout beyond the window | VERIFIED | https://github.com/n8n-io/n8n/tree/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4 (public-api-rate-limit.service.ts) |
| c3 | The limits n8n Cloud applies to its own instances | UNVERIFIED | not stated on https://docs.n8n.io/api/authentication/ nor https://docs.n8n.io/api/pagination/ (searched 2026-10-19); the fetcher must honour `Retry-After` |
| c4 | The rate-limit service is on master; whether `n8n@2.43.8` and older self-hosted releases ship it | UNVERIFIED | read on master only (https://github.com/n8n-io/n8n/blob/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4/packages/cli/src/public-api/public-api-rate-limit.service.ts) |

## d. Workflow JSON shape

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| d1 | A workflow has `id, name, active (deprecated, use activeVersionId), activeVersionId, isArchived, createdAt, updatedAt, versionId, triggerCount, nodes, connections, nodeGroups, settings, staticData, pinData, meta, tags, shared` | VERIFIED | https://github.com/n8n-io/n8n/blob/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4/packages/cli/src/public-api/v1/handlers/workflows/spec/paths/getWorkflows.generated.yml |
| d2 | A node has `id, name, type, typeVersion, position ([x, y] numbers), parameters, credentials` plus optional `webhookId, disabled, notes, notesInFlow, executeOnce, alwaysOutputData, retryOnFail, maxTries, waitBetweenTries, continueOnFail (deprecated), onError` | VERIFIED | https://github.com/n8n-io/n8n/blob/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4/packages/cli/src/public-api/v1/handlers/workflows/spec/paths/getWorkflows.generated.yml |
| d3 | `connections` is keyed by SOURCE node NAME, then connection type (`main`), then an array per output index, each an array of `{ node, type, index }` (target name, type, target input index) | VERIFIED | https://github.com/n8n-io/n8n/blob/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4/packages/cli/src/public-api/v1/handlers/workflows/spec/paths/getWorkflows.generated.yml "Connections between nodes, keyed by source node name"; `samples/workflow-switch-v3-rules.synthetic.json` |
| d4 | An empty inner array means an output with no connection (a Switch fallback left open) | VERIFIED | https://github.com/n8n-io/n8n/blob/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4/packages/nodes-base/nodes/Switch/V3/test/switch.rules.workflow.json |
| d5 | `pinData` is sample data keyed by node name; `excludePinnedData=true` drops it | VERIFIED | https://github.com/n8n-io/n8n/blob/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4/packages/cli/src/public-api/v1/handlers/workflows/spec/paths/getWorkflows.generated.yml |
| d6 | `settings` keys: `saveExecutionProgress, saveManualExecutions, saveDataErrorExecution, saveDataSuccessExecution, executionTimeout, errorWorkflow, timezone, executionOrder, binaryMode, callerPolicy, callerIds, timeSavedMode, timeSavedPerExecution, redactionPolicy, availableInMCP, customTelemetryTags, credentialResolverId` | VERIFIED | https://github.com/n8n-io/n8n/blob/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4/packages/cli/src/public-api/v1/handlers/workflows/spec/paths/getWorkflows.generated.yml |
| d7 | Workflow definitions hold no file or attachment URLs, so there is no URL expiry to handle; binary data lives only in executions, which the import does not read | VERIFIED | https://github.com/n8n-io/n8n/blob/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4/packages/cli/src/public-api/v1/handlers/workflows/spec/paths/getWorkflows.generated.yml: no file field in the workflow or node schema |
| d8 | A Switch v3.2 fallback is `options.fallbackOutput: "extra"` (plus `renameFallbackOutput` for its label) and is the output index after the last rule: the editor renders the sandbox workflow's index 2 as the fallback `other`. A Set v3.4 node stores `assignments.assignments[{ id, name, value, type }]` | VERIFIED | `samples/ui-download-workflow.real.json` |

## e. CLI export file

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| e1 | `n8n export:workflow` flags: `--all`, `--id`, `--output`/`-o`, `--pretty`, `--separate`, `--backup` (= `--all --pretty --separate`) | VERIFIED | https://docs.n8n.io/hosting/cli-commands/ |
| e2 | Without `--separate`, the output file is ONE JSON ARRAY of workflows, even for a single workflow | VERIFIED | https://github.com/n8n-io/n8n/tree/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4 (export/workflow.ts, `JSON.stringify(workflowsToExport)`); `samples/export-all-workflows.synthetic.json` |
| e3 | With `--separate` (or `--backup`), one file per workflow named `<id>.json` in the `--output` directory, each a single workflow OBJECT | VERIFIED | https://github.com/n8n-io/n8n/tree/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4 (export/workflow.ts) |
| e4 | The editor's single-workflow export (workflow menu > "Export JSON", formerly "Download") is ONE workflow object, two-space indented, no trailing newline, with the same `nodes`/`connections` shape and top-level keys `name, nodes, pinData, connections, active, settings, versionId, meta.instanceId, nodeGroups, id, tags`; it carries none of the API's `createdAt`, `updatedAt`, `isArchived`, `shared`, `triggerCount` | VERIFIED | `samples/ui-download-workflow.real.json` (captured 2026-10-20 on n8n Cloud 2.43.8) |
| e5 | An exported file may lack `id`, `active`, `settings` (older fixtures carry only `nodes, pinData, connections`) | VERIFIED | https://github.com/n8n-io/n8n/blob/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4/packages/nodes-base/nodes/Code/test/Code.workflow.json |

## f. Expressions

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| f1 | Expressions are written `{{ ... }}`; a parameter whose stored string starts with `=` is an expression (`"={{ $json.firstname }}"`), a plain string is literal | VERIFIED | https://docs.n8n.io/code/expressions/ and `samples/workflow-if-v2.synthetic.json` |
| f2 | `$json.x` reads the current item's JSON | VERIFIED | https://docs.n8n.io/code/expressions/ |
| f3 | `$("<node-name>").item`, `.first()`, `.all()`, `.last()`, `.itemMatching()`, `.params`, `.isExecuted` read another node's output | VERIFIED | https://docs.n8n.io/code/builtin/output-other-nodes/ |
| f4 | The legacy `$node["Name"].json` (and `.context`) form still appears in stored workflows | VERIFIED | https://github.com/n8n-io/n8n/blob/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4/packages/nodes-base/nodes/SplitInBatches/test/SplitInBatches.workflow_v2.json |
| f5 | `$node[...]` is deprecated in favour of `$("Name")` | UNVERIFIED | third-party only: https://community.n8n.io/t/understanding-the-differences-between-node-and-expressions-in-n8n/34384 ; https://docs.n8n.io/code/builtin/output-other-nodes/ does not mention `$node` |

## g. Core node types and parameter shapes

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| g1 | Type names are package-prefixed: `n8n-nodes-base.if`, `.switch`, `.merge`, `.splitInBatches`, `.code`, `.httpRequest`, `.webhook`, `.scheduleTrigger`, `.manualTrigger`, `.set`, `.noOp` | VERIFIED | https://github.com/n8n-io/n8n/tree/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4/packages/nodes-base/nodes |
| g2 | Current `defaultVersion`s: If 2.4, Switch 3.5, Merge 3.2, SplitInBatches 3, Code 2, HTTP Request 4.5; older `typeVersion`s stay valid in stored workflows and must still be read | VERIFIED | `defaultVersion` in If.node.ts, Switch.node.ts, Merge.node.ts, SplitInBatches.node.ts, Code.node.ts, HttpRequest.node.ts under https://github.com/n8n-io/n8n/tree/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4/packages/nodes-base/nodes |
| g4 | IF v2: `parameters.conditions = { options: { caseSensitive, leftValue, typeValidation }, conditions: [{ id?, leftValue, rightValue, operator: { type, operation, singleValue? } }], combinator: "and" or "or" }`; output 0 = true, output 1 = false | VERIFIED | https://github.com/n8n-io/n8n/blob/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4/packages/nodes-base/nodes/If/test/v2/IfV2.string.json; `samples/workflow-if-v2.synthetic.json` |
| g5 | IF v1 (legacy): `parameters.conditions = { boolean or string or number or dateTime: [{ value1, value2, operation? }] }` | VERIFIED | https://github.com/n8n-io/n8n/blob/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4/packages/nodes-base/nodes/SplitInBatches/test/SplitInBatches.workflow_v2.json (IF typeVersion 1) |
| g6 | Switch v3 (rules mode): `parameters.rules.values[]` each `{ conditions: <same filter shape as IF v2>, renameOutput, outputKey }`; output index = rule index; optional fallback output | VERIFIED | https://github.com/n8n-io/n8n/blob/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4/packages/nodes-base/nodes/Switch/V3/test/switch.rules.workflow.json; `samples/workflow-switch-v3-rules.synthetic.json` |
| g7 | Merge v3: `mode` one of `append`, `combine`, `combineBySql`, `chooseBranch`; combine uses `combineBy` (`combineByFields` with `fieldsToMatchString`, `joinMode`, `outputDataFrom`); inputs wired by target `index` 0, 1, ... | VERIFIED | https://github.com/n8n-io/n8n/blob/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4/packages/nodes-base/nodes/Merge/v3/actions/versionDescription.ts |
| g8 | Merge v2 combine shape: `mode: "combine"`, `mergeByFields.values[{ field1, field2 }]`, `joinMode`, `outputDataFrom` | VERIFIED | https://github.com/n8n-io/n8n/blob/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4/packages/nodes-base/nodes/Merge/test/node/workflow.combine.mergeByFields.json |
| g9 | SplitInBatches v3 ("Loop Over Items"): `parameters.batchSize`, `options.reset`; TWO outputs, index 0 `done`, index 1 `loop` (the loop body connects back to its input) | VERIFIED | https://github.com/n8n-io/n8n/tree/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4 (SplitInBatchesV3.node.ts) |
| g10 | Code: `mode` `runOnceForAllItems` (default) or `runOnceForEachItem`; v2 `language` `javaScript` or `pythonNative`; code in `jsCode` or `pythonCode`; Python sees `_items` / `_item` | VERIFIED | https://github.com/n8n-io/n8n/blob/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4/packages/nodes-base/nodes/Code/Code.node.ts and descriptions/PythonCodeDescription.ts |
| g11 | HTTP Request v3+ (typeVersion 3 to 4.5): `method`, `url`, `authentication`, `sendQuery` + `queryParameters.parameters[{name,value}]`, `sendBody` + `bodyParameters.parameters[{name,value}]` or `specifyBody: "json"` + `jsonBody`, `options` | VERIFIED | https://github.com/n8n-io/n8n/blob/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4/packages/nodes-base/nodes/HttpRequest/test/node/workflow.post.json; `samples/workflow-http-request-v3-post.synthetic.json` |
| g12 | Resource-locator parameters are stored as `{ "__rl": true, "value": "...", "mode": "id" or "list" or "url" }` (e.g. Slack `channelId`) | UNVERIFIED | parameter name `channelId` and `select` read in https://github.com/n8n-io/n8n/blob/f73dc337f8dc61a4fd44aebe41c55faafe4f53a4/packages/nodes-base/nodes/Slack/V2/MessageDescription.ts; the stored `__rl` envelope was not read in a fixture |

## h. What the fake vendor server reproduces

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| h1 | The list sample's fourth workflow, Legacy invoice sync, is archived (`isArchived: true`, `active: false`, d1); the list still pages in two at the fake's default page size of two | VERIFIED | `samples/list-workflows.synthetic.json` |

## Verdict for the plan

- **Feasible as planned.** One authenticated call family (`GET /api/v1/workflows`, cursor
  pagination, `limit` up to 250) returns every workflow with its full graph; the CLI export is the
  same objects in a JSON array (or one object per file with `--separate`), so the online and the
  offline paths feed one adapter. The adapter must accept both the array and the single-object
  file shapes (e2, e3) and tolerate missing top-level keys (e5).
- **No attachment work**: workflow definitions carry no file URLs (d7).
- **Rate limiting** is off by default on self-hosted and unknown on Cloud (c1, c3): honour
  `Retry-After` on a 429 and do not plan around a fixed budget.
- **Map by node `type` + `typeVersion`**, not by name; keep IF v1 and v2, Merge v2 and v3 as
  distinct shapes (g4, g5, g7, g8). Expressions (`={{ }}`, `$json`, `$("Name")`, legacy
  `$node[...]`) are carried as text and reported, not evaluated.
- **The editor export** (e4) is the same object as one `--separate` file: the offline adapter reads it
  unchanged.
- **Defer**: resource-locator unwrapping (g12) until a real capture confirms the envelope.
