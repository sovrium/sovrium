# Zapier facts for the automation import (2026-10-19)

Retrieved 2026-10-19.

Read from help.zapier.com, docs.zapier.com (Markdown versions, with the Workflow API's embedded
OpenAPI `info.version: 2026.7.0`) and community.zapier.com. The headline finding: **a read API for
Zap definitions DOES exist** (`GET https://api.zapier.com/v2/zaps`, scope `zap:all`), which the
plan's matrix denied; but it needs an OAuth client that Zapier issues only to a published public
integration, so it is not a drop-in fetch path (section b).

## a. File exports

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| a1 | Team and Enterprise accounts can export Zaps as JSON from Settings, Security and data, Data management: "Download my Zap workflows" (own Zaps) and, for owners and super admins, "Download private and shared Zap workflows" (emailed); the help page marks Free and Professional unavailable | VERIFIED | https://help.zapier.com/hc/en-us/articles/8496308481933 |
| a2 | The same Team/Enterprise page imports such a JSON file ("Upload my Zap workflows") into a dated "Imported Zap workflows" folder; connections must be re-made; import is off during the free trial | VERIFIED | https://help.zapier.com/hc/en-us/articles/8496308481933 |
| a3 | The account-owner export is "a zip file that contains a JSON file of all the Zap workflows in the account", adding status (on or off) and created and last-changed dates over the per-user export (Zapier staff post, 2022-08-24) | VERIFIED | https://community.zapier.com/product-updates/account-owners-can-now-export-all-zaps-in-a-teams-account-17562 |
| a4 | "Export my data" (same settings section, no plan box on the page) emails a ZIP holding `Zapfile.json`, which "contains an export of all undeleted Zap workflows, focusing on the data needed to run each Zap" with "the values of the inputs and outputs of each Zap step and references to the output of previous steps"; plus `task_history_download_urls_[pagenumber].csv` and per-product files for Agents, Chatbots, MCP and Knowledge (page updated 2026-05-29) | VERIFIED | https://help.zapier.com/hc/en-us/articles/8496289406349 |
| a5 | `Zapfile.json` is NOT a `zapier-platform` CLI artefact: it is the Zap part of the account data (GDPR-style) export | VERIFIED | https://help.zapier.com/hc/en-us/articles/8496289406349 |
| a6 | "Free and Pro plans cannot export at all" (the plan's matrix) | DISPROVED | https://help.zapier.com/hc/en-us/articles/8496289406349 ("Export my data", no plan restriction stated, yields `Zapfile.json` of all undeleted Zaps); the Team/Enterprise gate of https://help.zapier.com/hc/en-us/articles/8496308481933 covers only the Download/Upload Zap workflows settings |
| a7 | The JSON of the Zaps-list "Export Zaps" download (available on a Professional trial, as a direct browser download) is `{ metadata: { version: 2 }, zaps: [{ id, title, nodes: { "<id>": node } }] }`; node ids are renumbered from 1 across the file; the `Zapfile.json` of "Export my data" and "Download all private and shared Zaps" are EMAILED, not downloaded, and were not captured | VERIFIED | `samples/zap-export.real.json` (captured 2026-10-20) |
| a8 | Both files share one shape: `{ "metadata": { "version": 2 }, "zaps": [ { id, title, nodes: { "<stepId>": { id, paused, type_of (read, write, filter), action, selected_api, params, meta, parent_id, root_id, authentication_id, title } } } ] }`; Paths appear as a `BranchingAPI` `branch` node whose children are `filter` nodes carrying `params.filter_criteria` | UNVERIFIED | third-party only: https://github.com/toddmoy/node-based-zap-examples (exports dated 2020); `samples/zap-export.synthetic.json` follows it |
| a8b | A live node is `{ id, paused, type_of (read, write, filter), params, meta { $editor { has_automatic_issues }, stepTitle?, parammap? }, triple_stores { copied_from, created_by, polling_interval_override, block_and_release_limit_override, spread_tasks }, parent_id, root_id, action, selected_api ("ScheduleCLIAPI@1.7.0", "CodeCLIAPI@1.0.1", "ZapierFormatterCLIAPI@1.0.8", "FilterAPI", "BranchingAPI"), title, authentication_id }`; the trigger has `parent_id: null`, `root_id: null` | VERIFIED | `samples/zap-export.real.json` |
| a9 | Whether `Zapfile.json` (from "Export my data") and the Download Zap workflows file are the same format | UNVERIFIED | neither https://help.zapier.com/hc/en-us/articles/8496308481933 nor https://help.zapier.com/hc/en-us/articles/8496289406349 says; a Free-plan capture is needed |
| a10 | Run history export (CSV or JSON, up to 5000 runs) is separate and not a Zap definition | VERIFIED | https://help.zapier.com/hc/en-us/articles/8496294549005 |
| a11 | Exports carry no file payloads; `Zapfile.json` siblings link run data by URL, and the Knowledge file-upload links are valid 24 hours (not read by the import) | VERIFIED | https://help.zapier.com/hc/en-us/articles/8496289406349 |

## b. Read API (the ⚠ "none for reads" row)

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| b1 | "Zapier has no public read API for Zap definitions" (the plan's matrix) | DISPROVED | https://docs.zapier.com/powered-by-zapier/api-reference/zaps/get-zaps-v2 |
| b2 | `GET https://api.zapier.com/v2/zaps` returns the authenticated user's Zaps; scope `zap` (only Zaps using the caller's integration), `zap:all` (all the user's Zaps), `zap:account:all` (all Zaps the user can access, with `include_shared=true`) | VERIFIED | https://docs.zapier.com/powered-by-zapier/api-reference/zaps/get-zaps-v2 |
| b3 | Each Zap is `{ type: "zap", id, is_enabled, last_successful_run_date, updated_at, title, links: { html_editor }, steps: [ { action, authentication, inputs, title } ] }`; `steps` is a flat ordered list | VERIFIED | https://docs.zapier.com/powered-by-zapier/api-reference/zaps/get-zaps-v2.md (ExpandedZap, ExpandedZapStep); `samples/get-zaps-v2.synthetic.json` |
| b4 | `step.action` is an id string (`uag:<uuid>`, "unstable, may change") unless `expand=steps.action`, which returns an Action `{ id, key (stable), app, action_type, is_instant, title, description }`; `action_type` is one of `READ`, `READ_BULK`, `WRITE`, `SEARCH`, `SEARCH_OR_WRITE`, `SEARCH_AND_WRITE`, `FILTER` | VERIFIED | https://docs.zapier.com/powered-by-zapier/api-reference/zaps/get-zaps-v2.md (Action schema) |
| b5 | An expanded `app` carries `key` (e.g. `HubSpotCLIAPI`) and `selected_api` (e.g. `HubSpotCLIAPI@1.4.18`) | VERIFIED | https://docs.zapier.com/powered-by-zapier/api-reference/zaps/get-zaps-v2.md (Apps schema) |
| b6 | How Paths and Filter appear: in the export a Paths step is a `BranchingAPI` node with `action: "branch"`, and each path is a CHILD node `type_of: "filter"`, `selected_api: "BranchingAPI"`, `action: "filter"`, `params { color, emoji, path_eval_index }`, `meta.stepTitle` ("Path A"); a path's steps hang under it by `parent_id`; a plain Filter is `type_of: "filter"`, `selected_api: "FilterAPI"`. In the `GET /v2/zaps` `steps` list (no parent key) it stays unknown | VERIFIED | `samples/zap-export.real.json` (the v2 API side still unread) |
| b7 | Access needs a user access token from the OAuth 2.0 authorization-code flow (`https://api.zapier.com/v2/authorize`, token at `https://zapier.com/oauth/token/`, `token_type: Bearer`, `expires_in: 36000`, refresh token) | VERIFIED | https://docs.zapier.com/powered-by-zapier/authentication/methods/user-access-token.md |
| b8 | The OAuth Client ID and Secret exist only after the caller's app is published as a PUBLIC integration in Zapier's App Directory | VERIFIED | https://docs.zapier.com/powered-by-zapier/authentication/methods/user-access-token.md and https://docs.zapier.com/powered-by-zapier/authentication/methods/app-access-token.md |
| b9 | A personal API key or token that a user could paste into a CLI for `GET /v2/zaps` | UNVERIFIED | none found in https://docs.zapier.com/powered-by-zapier/authentication/getting-started.md (user access token, app access token, client ID only) nor in the SDK CLI reference https://docs.zapier.com/sdk/cli-reference.md (no Zap listing command) |

## c. Pagination, rate limits, errors

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| c1 | Offset pagination: `limit` (default 10) and `offset`; response `{ links: { next, prev }, meta: { count, offset, limit }, data: [...] }` | VERIFIED | https://docs.zapier.com/powered-by-zapier/api-reference/zaps/get-zaps-v2.md (example) |
| c2 | The OpenAPI declares the 200 body as an ARRAY of that object, and its example is a one-element array; whether the live body is the bare object | UNVERIFIED | https://docs.zapier.com/powered-by-zapier/api-reference/zaps/get-zaps-v2.md (`type: array`, `items: ExpandedZapsResponse`); `samples/get-zaps-v2.synthetic.json` uses the bare object and the fetcher must accept both |
| c3 | Maximum `limit`, and whether `meta.count` is the total or the page size | UNVERIFIED | not stated at https://docs.zapier.com/powered-by-zapier/api-reference/zaps/get-zaps-v2.md |
| c4 | Rate limits: 60 requests per minute per IP and 150 per minute per partner, whichever first; a 429 is followed by a 60-second cooldown | VERIFIED | https://docs.zapier.com/powered-by-zapier/api-reference/zaps/get-zaps-v2 (Rate limiting) |
| c5 | The 429 response declares `Retry-After`, `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` headers and an `ErrorResponse` body `{ errors: [ { status, code, title, detail, source, meta } ] }` | VERIFIED | https://docs.zapier.com/powered-by-zapier/api-reference/zaps/get-zaps-v2.md (429 response and ErrorResponse schema) |

## d. Mapping syntax

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| d1 | A value wrapped in `{{ }}` is a "curly", a mapped field; only the outermost pair is interpreted | VERIFIED | https://help.zapier.com/hc/en-us/articles/39830746366477 |
| d2 | Workflow API inputs reference an earlier step's output field id in curlies: `{{full_name}}`, `{{customer__full_name}}`, or with a step alias `{{crm-engagement-report.full_name}}` | VERIFIED | https://docs.zapier.com/powered-by-zapier/zap-creation/how-to-build-a-workflow.md and the Get Zaps v2 example in https://docs.zapier.com/powered-by-zapier/api-reference/zaps/get-zaps-v2 |
| d3 | Editor-built Zaps store mappings as `{{<stepId>__<field>}}` with `__` separating nested keys (e.g. `74319203__ts`, `1__channel__name`) | UNVERIFIED | third-party only: https://github.com/toddmoy/node-based-zap-examples (README `selectedGives`, filter `key`) |

## e. Never importable

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| e1 | Connections (credentials) never travel with an export or import; they are reconnected | VERIFIED | https://help.zapier.com/hc/en-us/articles/8496308481933 |
| e2 | Zapier Interfaces have no export or read surface | UNVERIFIED | not covered by any page read here (the account data export lists Zaps, Agents, Chatbots, MCP, Knowledge only: https://help.zapier.com/hc/en-us/articles/8496289406349) |

## Verdict for the plan

- **Correct the matrix**: Zapier HAS a read API for Zap definitions (b1, b2), and Free/Pro users
  CAN export their Zaps through "Export my data" (`Zapfile.json`, a4, a6). The report must not say
  "Free and Pro cannot export".
- **Do not build the API fetch now.** It needs a Zapier OAuth client, which exists only once
  Sovrium publishes a public integration in Zapier's App Directory (b8), and its flat `steps` list
  does not show how Paths and filters are encoded (b6). Defer it to a later phase gated on that
  integration; the `fake` block in `manifest.json` pins the contract so the fetcher can be written
  and tested the day the client exists.
- **Build the file import first, but only after a real capture.** The export JSON is undocumented
  (a7); the only description is a 2020 third-party sample (a8), which
  `samples/zap-export.synthetic.json` follows. Pin a real `Zapfile.json` (Free account) and a
  Team "Download my Zap workflows" file before writing the adapter, and settle a8, a9, d3.
- Connections are always reported as "reconnect" (e1); Interfaces stay "never importable".
