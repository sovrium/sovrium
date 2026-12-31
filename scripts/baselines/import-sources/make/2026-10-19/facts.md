# Make facts for the automation import, Web API v2 (2026-10-19)

Retrieved 2026-10-19.

Read from developers.make.com (the Web API v2 reference, whose per-page OpenAPI is embedded in each
page's Markdown version), help.make.com, and two repositories of Make's own GitHub organisation
(`integromat`, MIT): `make-typescript-sdk` at `b09a3791aa4f045a1bdc140c089ae458b4d01813` and
`make-skills` at `c4f35df44df20ab538dbdf9df524671c336522ab`.

## a. Fetch surface and auth

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| a1 | The API URL is `https://{zone_url}/api/v2/{endpoint}`; zones are `eu1.make.com`, `eu2.make.com`, `us1.make.com`, `us2.make.com`, `eu1.make.celonis.com`, `us1.make.celonis.com`; the zone is the host in the organisation's dashboard URL and a wrong zone fails | VERIFIED | https://developers.make.com/api-documentation/getting-started/api-structure.md |
| a2 | Auth header `Authorization: Token <api-token>`; OAuth 2.0 is an alternative | VERIFIED | https://developers.make.com/api-documentation/authentication.md |
| a3 | Listing scenarios and reading a blueprint need the `scenarios:read` scope | VERIFIED | https://developers.make.com/api-documentation/api-reference/scenarios.md (operation `security`) and https://developers.make.com/api-documentation/authentication/api-scopes-overview.md |
| a4 | `GET /scenarios` lists scenarios; exactly one of `teamId` or `organizationId` is required (both is a 400); filters include `folderId`, `isActive`, `concept`, `type` (`scenario` or `tool`), `deleted`, `name`, `cols[]` | VERIFIED | https://developers.make.com/api-documentation/api-reference/scenarios.md and https://developers.make.com/api-documentation/troubleshooting/http-status-codes.md |
| a5 | `GET /scenarios` response is `{ "scenarios": [...], "pg": {...} }`; a scenario carries `id, name, teamId, hookId, folderId, isActive, isPaused, isinvalid, usedPackages, usedModules, scheduling, lastEdit, createdByUser, updatedByUser` among others, but NOT its blueprint | VERIFIED | https://developers.make.com/api-documentation/api-reference/scenarios.md; `samples/list-scenarios.json` |
| a6 | `GET /scenarios/{scenarioId}/blueprint` returns `{ "code": "OK", "response": { "blueprint": {...}, "scheduling": {...}, "idSequence", "created", "last_edit", "version" } }`; query `blueprintId` picks an older version, `draft=true` the draft | VERIFIED | https://developers.make.com/api-documentation/api-reference/scenarios/blueprints.md; `samples/get-blueprint.json` |
| a7 | `GET /scenarios/{scenarioId}/blueprints` lists versions (`scenariosBlueprints[]`), only those under 60 days old | VERIFIED | https://developers.make.com/api-documentation/api-reference/scenarios/blueprints.md |
| a8 | Free-plan organisations can call the API: a Free organisation's token with `scenarios:read` reads scenarios and blueprints (200), under a 30 requests per minute limit (`x-ratelimit-limit: 30`) | VERIFIED | `samples/list-scenarios.real.json`, `samples/get-blueprint.real.json` (captured 2026-10-20 on a Free organisation) |

## b. Pagination

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| b1 | Offset pagination with `pg[offset]` (default 0) and `pg[limit]` (default varies by resource), plus `pg[sortBy]`, `pg[sortDir]` (`asc` or `desc`); brackets are URL-encoded in practice (`pg%5Blimit%5D`) | VERIFIED | https://developers.make.com/api-documentation/pagination-sorting-filtering/pagination-and-sorting.md |
| b2 | The response echoes `pg: { sortBy, sortDir, limit, offset }`; there is no total count and no next link, so the client stops when fewer than `limit` items come back | VERIFIED | https://developers.make.com/api-documentation/api-reference/scenarios.md (`pg` schema); `samples/list-scenarios.json` |
| b3 | The maximum `pg[limit]` for `GET /scenarios` is 10000; above it the API answers 400 `{"detail":"Available maximum limit 10000.","code":"SC400"}` | VERIFIED | `samples/error-400-page-limit.real.json` |
| b4 | `GET /scenarios` sorts by `proprietal` descending by default; `pg[sortBy]=id` gives a stable order for offset paging | VERIFIED | https://developers.make.com/api-documentation/api-reference/scenarios.md |

## c. Rate limits and errors

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| c1 | Limits per organisation plan: Core 60, Pro 120, Teams 240, Enterprise 1000 requests per minute; `GET /organizations/{organizationId}` returns the actual one in `license.apiLimit` | VERIFIED | https://developers.make.com/api-documentation/getting-started/rate-limiting |
| c2 | Over the limit: HTTP 429 with the message `Requests limit for organization exceeded, please try again later.`; wait one minute for the window to reset | VERIFIED | https://developers.make.com/api-documentation/getting-started/rate-limiting and https://developers.make.com/api-documentation/troubleshooting/http-status-codes.md |
| c3 | API errors other than 429 share the body `{ "detail", "message", "code", "suberrors" }` (for example `SC403`, `SC400`); the 429 does not (c4) | VERIFIED | https://developers.make.com/api-documentation/troubleshooting/http-status-codes.md and `samples/error-400-page-limit.real.json` |
| c4 | A 429 carries a `Retry-After` header in seconds (35 observed) and `x-ratelimit-limit`, `x-ratelimit-remaining: 0`, `x-ratelimit-reset` (epoch seconds); its body is the bare text `Requests limit for organization exceeded, please try again later.` served as `text/html`, with no JSON envelope and no `code` | VERIFIED | `samples/error-429.real.txt` (captured 2026-10-20; headers read on the same response) |
| c5 | Every API response carries `x-ratelimit-limit`, `x-ratelimit-remaining` and `x-ratelimit-reset`, so a fetcher can pace itself before the 429 | VERIFIED | `samples/get-blueprint.real.json` (headers read on the capture, 2026-10-20) |

## d. Blueprint structure

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| d1 | A blueprint is `{ name, flow[], metadata, scheduling?, interface?, io? (deprecated) }` | VERIFIED | `reference/make-sdk-blueprint-types.md` (`Blueprint`) |
| d2 | A module (node) is `{ id (int), module ("app:action"), version (int), mapper?, parameters?, metadata?, routes?, onerror?, listener?, filter? }` | VERIFIED | `reference/make-sdk-blueprint-types.md` (`BlueprintNode`); https://developers.make.com/api-documentation/api-reference/scenarios/blueprints.md |
| d3 | `parameters` holds static configuration (connection `__IMTCONN__`, webhook `hook`, aggregator `feeder`); `mapper` holds per-bundle mapped values | VERIFIED | https://github.com/integromat/make-skills/blob/c4f35df44df20ab538dbdf9df524671c336522ab/skills/make-scenario-building/references/mapping.md and `reference/make-skills-filters-and-routers.md` |
| d4 | `metadata.designer` holds canvas `{ x, y }`; `metadata.restore` holds UI labels; `metadata.expect` and `metadata.parameters` describe fields | VERIFIED | https://developers.make.com/api-documentation/api-reference/scenarios/blueprints.md (module `metadata` schema) |
| d5 | Blueprint `metadata.scenario` keys include `roundtrips` (deprecated, always 1), `maxErrors`, `autoCommit`, `autoCommitTriggerLast`, `sequential`, `confidential`, `dataloss`, `dlq`, `freshVariables` | VERIFIED | https://developers.make.com/api-documentation/api-reference/scenarios/blueprints.md; `samples/get-blueprint.json` |
| d6 | `onerror` is an array of handler modules attached to a module; the documented handler mapper has `count`, `retry`, `interval` (the Break directive) | VERIFIED | https://developers.make.com/api-documentation/api-reference/scenarios/blueprints.md (`onerror` schema) |
| d7 | The error-handler directive Break is `builtin:Break` with mapper `{ count, retry, interval }`; the editor labels it "Retry" and refuses to run it unless the scenario stores incomplete executions (a `badsettings` message in `metadata.designer.messages`) | VERIFIED | `samples/export-blueprint.real.json` |
| d7b | The module names of the other directives (Ignore, Resume, Rollback, Commit) | UNVERIFIED | not read in https://github.com/integromat/make-skills/blob/c4f35df44df20ab538dbdf9df524671c336522ab/skills/make-scenario-building/examples/error-handler.json nor captured |
| d8 | `scheduling.type` is one of `immediately`, `indefinitely`, `once`, `daily`, `weekly`, `monthly`, `yearly`, with `interval` in seconds, `time`, `days`, `months`, `restrict` | VERIFIED | https://developers.make.com/api-documentation/api-reference/scenarios/blueprints.md (`scheduling` schema) |
| d9 | The UI "Export blueprint" (three dots menu) downloads a `.json` file whose top level is the bare blueprint object `{ name, flow, metadata }` (no `code`/`response` envelope), four-space indented; its `metadata` adds `zone` and `notes`, which the API blueprint lacks | VERIFIED | `samples/export-blueprint.real.json` against `samples/get-blueprint.real.json` |
| d10 | Blueprints carry no files or expiring URLs; connections are referenced by id only and must be recreated after import | VERIFIED | https://help.make.com/blueprints.md ("users still need to create connections") |

## e. Routers and filters (the ⚠ row)

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| e1 | The router module is `builtin:BasicRouter` (version 1) | VERIFIED | https://github.com/integromat/make-skills/blob/c4f35df44df20ab538dbdf9df524671c336522ab/skills/make-scenario-building/examples/router-fanout.json |
| e2 | In a blueprint, a router node carries `routes: [ { flow: [ <modules> ] }, ... ]`; routes nest, nothing after the router in the parent `flow` | VERIFIED | `reference/make-sdk-blueprint-types.md` (`routes?: Array<BlueprintRoute>`, `BlueprintRoute = { flow: BlueprintNode[] }`) |
| e3 | A filter is a property of the module it gates: `filter: { name, conditions: [[ { a, o, b } ]] }`; outer array OR-ed, inner AND-ed; `b` absent for `exist`/`notexist` | VERIFIED | `reference/make-sdk-blueprint-types.md` (`filter`) and `reference/make-skills-filters-and-routers.md` |
| e4 | A route's condition is the filter on the route's FIRST module; all matching routes run, in index order; routes never rejoin | VERIFIED | `reference/make-skills-filters-and-routers.md` (Router) |
| e5 | Filter operators are namespaced by type: `text:equal`, `text:notequal`, `text:contain`, `text:startwith`, `text:pattern`, `number:equal`, `number:greater`, `number:less`, `number:greaterorequal`, `date:greater`, `date:less`, `boolean:equal`, `array:contain`, `exist`, `notexist` (the list is not claimed complete) | VERIFIED | `reference/make-skills-filters-and-routers.md` (Filter) |
| e6 | The router's fallback route is marked on the ROUTER: `parameters: { "else": <route index> }`; that route's first module keeps a `filter` with its label and an empty `conditions: []`, and the route stays in `routes[]` at its index | VERIFIED | `samples/export-blueprint.real.json` (route 2, "Everything else") |
| e7 | `builtin:BasicIfElse` holds `branches: [{ type: "condition", label, merge, conditions: [[{ a, o, b }]], flow }, { type: "else", label, merge, disabled, flow }]`; the branches rejoin in the NEXT module of the parent flow, `builtin:BasicMerge`, whose `outputs: [{ name, mappings: [<one value per branch>] }]` and `filters: [null, ...]` follow branch order | VERIFIED | `samples/export-blueprint.real.json` (modules 9 and 12) |

## f. Mapping syntax and common modules

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| f1 | Values reference upstream output by module id: `{{1.email}}`; nested `{{3.items[1].name}}` (1-based); a key with spaces is wrapped in backticks inside the braces (`{{1.` + backtick + `Customer Name` + backtick + `}}`); the whole bundle is `1` in backticks inside the braces | VERIFIED | https://github.com/integromat/make-skills/blob/c4f35df44df20ab538dbdf9df524671c336522ab/skills/make-scenario-building/references/mapping.md |
| f2 | Functions are IML inside the braces, arguments separated by `;`: `{{formatDate(now; "YYYY-MM-DD")}}` | VERIFIED | https://github.com/integromat/make-skills/blob/c4f35df44df20ab538dbdf9df524671c336522ab/skills/make-scenario-building/references/mapping.md |
| f3 | Module ids used in flow control: iterator `builtin:BasicFeeder` (`mapper.array`), aggregator `builtin:BasicAggregator` (`parameters.feeder`), repeater `builtin:BasicRepeater`, variables `util:SetVariable2`, `util:GetVariable2`, webhook `gateway:CustomWebHook` | VERIFIED | https://github.com/integromat/make-skills/blob/c4f35df44df20ab538dbdf9df524671c336522ab/skills/make-scenario-building/references/flow-control.md |
| f4 | The HTTP module is `http:ActionSendData`; its mapper keys include `url, method, headers, qs, bodyType, parseResponse, gzip, shareCookies, followRedirect, useQuerystring, rejectUnauthorized, timeout, authUser, authPass, ca` | VERIFIED | `reference/make-sdk-blueprint-types.md` (comment `'http:ActionSendData'`); https://developers.make.com/api-documentation/api-reference/scenarios/blueprints.md (example `mapper` schema) |
| f5 | Third-party app module names (`slack:CreateMessage`, `google-sheets:addRow`) and versions move with the app; the import keeps the `app:action` string and reports it | VERIFIED | https://github.com/integromat/make-skills/blob/c4f35df44df20ab538dbdf9df524671c336522ab/skills/make-scenario-building/examples/README.md ("app versions move") |

## Verdict for the plan

- **Feasible as planned.** Fetch is `GET /scenarios?teamId=` (offset paging, stop on a short
  page) then one `GET /scenarios/{id}/blueprint` per scenario, on the user's zone host with
  `Authorization: Token`. The router and filter shapes the plan flagged are now VERIFIED from
  Make's own MIT SDK types (e2, e3): routes nest as `routes[].flow`, a filter sits on the module it
  gates, and a route's condition is its first module's filter.
- **Budget the calls**: N scenarios cost N+ceil(N/limit) requests against 60 per minute on Core;
  on a 429 wait 60 s (c2, c4).
- **Accept both file shapes** offline: the API envelope (`response.blueprint`) and a bare
  blueprint with top-level `flow` (d9).
- **Defer** if-else/merge (e7) and the router fallback marker (e6) until a real export is pinned;
  until then a router imports as independent filtered branches and an if-else is reported.
- **Sandbox**: a Make Core organisation with an API token (`scenarios:read`) and one scenario
  using a router with a fallback, an if-else + merge, an iterator/aggregator and an error handler
  would replace `samples/get-blueprint-router.synthetic.json` and settle d7, d9, e6, e7.
