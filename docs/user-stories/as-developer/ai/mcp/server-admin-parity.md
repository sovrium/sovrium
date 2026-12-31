# Admin Read Parity over MCP (Every Admin Read, One Tool)

> **Feature Area**: AI - MCP - Server (Admin reads, every area)
> **Schema**: the wire contracts under `src/domain/models/api/admin/` (reused as-is, one per mirrored route) + `src/domain/models/api/admin/mcp/tools.ts` (`admin` category)
> **E2E Specs**: `specs/ai/mcp/server-admin-parity/`

---

## Overview

`server-admin-reads.md` gives an admin's AI assistant the automation reads of the operator console over MCP. This file extends the same tool family to **every other read the admin API answers**: people and access, agent conversations, forms and submissions, buckets and files, links and connections, configuration and releases, the console overview, and the design system. Each tool runs the use-case its admin route runs, answers the JSON body (or text) that route answers, and leaves the audit trail that route leaves.

The rules the family obeys are those settled by `server-admin-reads.md` (DEC-291) and are not restated per area: the tools are **read-only**, **admin-tier only** (hidden from every other role in `tools/list` and refused at call time), **gated by `MCP_EXPOSE_INTERNALS`**, **reserved by exact compiled name** (a table whose tool would answer to one refuses the boot), and every call writes its **`system.ai_tool_calls` ledger row**, which records the call and never what it answered (DEC-312). This file adds the inventory and the per-area decisions (DEC-292).

### The inventory

One tool mirrors each read route of the admin read registry, so the family has exactly as many tools as the registry has reads; `every-admin-read-has-a-tool.spec.ts` names them all. The automation tools are specified in `server-admin-reads.md`; every other tool is a row below. A path parameter becomes an argument of the same name; query parameters become arguments with the route's own names and rules.

| Tool (`{app}_admin_…`)         | Mirrors `GET …`                                        | Arguments                                                                               | Answer decodes against                                                | Admin audit event (parity)                                           |
| ------------------------------ | ------------------------------------------------------ | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `users_overview`               | `/api/admin/users/overview`                            | `period`                                                                                | `usersOverviewResponseSchema`                                         | `user.overview.queried`                                              |
| `users_list`                   | `/api/admin/users`                                     | `q`, `page`, `limit`, `sort`, `order`                                                   | `adminUsersDirectoryResponseSchema`                                   | none                                                                 |
| `invitations_list`             | `/api/admin/invitations`                               | none                                                                                    | `adminInvitationsListResponseSchema`                                  | none                                                                 |
| `roles_list`                   | `/api/admin/roles`                                     | none                                                                                    | `adminRolesResponseSchema`                                            | none                                                                 |
| `groups_list`                  | `/api/admin/groups`                                    | none                                                                                    | `adminGroupsResponseSchema`                                           | none                                                                 |
| `organisation_graph`           | `/api/admin/organisation/graph`                        | `node`                                                                                  | `adminOrganisationGraphResponseSchema`                                | none                                                                 |
| `audit_log_list`               | `/api/admin/audit-log`                                 | `actorId`, `action`, `resourceType`, `transport`, `cursor`, `limit`                     | `auditLogListResponseSchema`                                          | none                                                                 |
| `audit_log_facets`             | `/api/admin/audit-log/facets`                          | none                                                                                    | `auditLogFacetsResponseSchema`                                        | none                                                                 |
| `audit_log_entry_read`         | `/api/admin/audit-log/:id`                             | `id`                                                                                    | `auditLogEntrySchema`                                                 | none                                                                 |
| `agents_list`                  | `/api/admin/agents`                                    | `cursor`, `limit`                                                                       | `agentsListResponseSchema`                                            | `agent.list.queried`                                                 |
| `agent_read`                   | `/api/admin/agents/:name`                              | `name`                                                                                  | `agentAdminDetailSchema`                                              | `agent.detail.queried`                                               |
| `agent_conversations_list`     | `/api/admin/agents/:name/conversations`                | `name`, `cursor`, `limit`, `from`, `to`, `q`, `userId`, `period`, `format`              | `agentConversationsListResponseSchema` (CSV text with `format`)       | `agent.conversation.list.queried`                                    |
| `agent_conversation_read`      | `/api/admin/agents/:name/conversations/:id`            | `name`, `id`                                                                            | `agentConversationDetailResponseSchema`                               | `agent.conversation.detail.queried`                                  |
| `forms_list`                   | `/api/admin/forms`                                     | `cursor`, `limit`, `search`, `include_deleted`                                          | `formsListResponseSchema`                                             | `form.list.queried`                                                  |
| `form_read`                    | `/api/admin/forms/:formName`                           | `formName`                                                                              | `formAdminDetailResponseSchema`                                       | `form.detail.queried`                                                |
| `form_submissions_list`        | `/api/admin/forms/:formName/submissions`               | `formName`, `cursor`, `limit`, `status`, `from`, `to`, `include_deleted`, `q`, `reveal` | `formsSubmissionsListResponseSchema`                                  | `form.submission.list.queried`                                       |
| `form_submission_read`         | `/api/admin/forms/:formName/submissions/:submissionId` | `formName`, `submissionId`, `reveal`, `audit`                                           | `formSubmissionDetailResponseSchema`                                  | `form.submission.detail.queried` (+ `form.submission.body.revealed`) |
| `form_analytics`               | `/api/admin/forms/:formName/analytics`                 | `formName`, `window`                                                                    | `formAnalyticsResponseSchema`                                         | `form.analytics.queried`                                             |
| `form_submissions_export`      | `/api/admin/forms/:formName/submissions/export`        | `formName`                                                                              | CSV text (not JSON)                                                   | `form.export.queried`                                                |
| `buckets_list`                 | `/api/admin/buckets`                                   | `cursor`, `limit`, `provider`, `include_deleted`                                        | `bucketsListResponseSchema`                                           | `bucket.list.queried`                                                |
| `buckets_overview`             | `/api/admin/buckets/overview`                          | `period`                                                                                | `bucketsOverviewResponseSchema`                                       | `bucket.overview.queried`                                            |
| `bucket_read`                  | `/api/admin/buckets/:bucketName`                       | `bucketName`                                                                            | `bucketAdminItemSchema`                                               | `bucket.list.queried` (scoped to the bucket)                         |
| `bucket_files_list`            | `/api/admin/buckets/:bucketName/files`                 | `bucketName`, `cursor`, `limit`, `sort`, `order`, `type`, `q`                           | `bucketFilesResponseSchema`                                           | `bucket.files.queried`                                               |
| `links_list`                   | `/api/admin/links`                                     | `cursor`, `limit`, `q`, `tag`, `source`, `state`, `include_archived`, `from`, `to`      | `adminLinksListResponseSchema`                                        | none                                                                 |
| `link_read`                    | `/api/admin/links/:slug`                               | `slug`                                                                                  | `adminLinkDetailResponseSchema`                                       | none                                                                 |
| `connections_list`             | `/api/admin/connections`                               | none                                                                                    | `connectionsListResponseSchema`                                       | `connection.list.queried`                                            |
| `connection_read`              | `/api/admin/connections/:id`                           | `id`                                                                                    | `connectionDetailResponseSchema`                                      | `connection.detail.queried`                                          |
| `releases_list`                | `/api/admin/releases`                                  | none                                                                                    | `releasesListResponseSchema`                                          | none                                                                 |
| `release_read`                 | `/api/admin/releases/:hash`                            | `hash` (a config hash or a release id)                                                  | `releaseDetailResponseSchema`                                         | none                                                                 |
| `decisions_list`               | `/api/admin/decisions`                                 | none                                                                                    | `decisionsCatalogResponseSchema`                                      | none                                                                 |
| `glossary_list`                | `/api/admin/glossary`                                  | none                                                                                    | `glossaryCatalogResponseSchema`                                       | none                                                                 |
| `config_schema`                | `/api/admin/config/schema`                             | none                                                                                    | `configSchemaResponseSchema`                                          | `config.schema.queried`                                              |
| `env_list`                     | `/api/admin/env`                                       | none                                                                                    | `envConfigResponseSchema`                                             | `config.env.queried`                                                 |
| `instance_read`                | `/api/admin/instance`                                  | `limit`                                                                                 | `instanceFactsResponseSchema`                                         | none                                                                 |
| `mcp_tools_list`               | `/api/admin/mcp/tools`                                 | `category`                                                                              | `mcpToolsResponseSchema`                                              | none                                                                 |
| `mcp_clients_list`             | `/api/admin/mcp/clients`                               | none                                                                                    | `connectedAiClientsResponseSchema`                                    | none                                                                 |
| `config_reflection`            | `/api/admin/config/reflection`                         | none                                                                                    | `configReflectionResponseSchema`                                      | none                                                                 |
| `config_declarations_list`     | `/api/admin/config/declarations`                       | `family`                                                                                | `configDeclarationsResponseSchema`                                    | none                                                                 |
| `config_version`               | `/api/admin/config/version`                            | none                                                                                    | `configVersionResponseSchema`                                         | `config.version.queried`                                             |
| `overview_read`                | `/api/admin/overview`                                  | none                                                                                    | `adminOverviewResponseSchema`                                         | none                                                                 |
| `attention_read`               | `/api/admin/attention`                                 | none                                                                                    | `adminAttentionResponseSchema`                                        | none                                                                 |
| `search`                       | `/api/admin/search`                                    | `q`                                                                                     | `adminSearchResponseSchema`                                           | none                                                                 |
| `footprint_overview`           | `/api/admin/footprint/overview`                        | none                                                                                    | `footprintOverviewResponseSchema`                                     | none                                                                 |
| `storage_status`               | `/api/admin/storage/status`                            | none                                                                                    | `storageStatusResponseSchema`                                         | none                                                                 |
| `tables_overview`              | `/api/admin/tables/overview`                           | `period`                                                                                | `tablesOverviewResponseSchema`                                        | `table.overview.queried`                                             |
| `record_access_read`           | `/api/admin/tables/:table/records/:recordId/access`    | `table`, `recordId`                                                                     | `recordAccessResponseSchema`                                          | none                                                                 |
| `design_system_json`           | `/api/admin/design-system.json`                        | `flat`, `mode`                                                                          | `designSystemDocumentSchema` (`flatTokensResponseSchema` with `flat`) | `config.design.queried`                                              |
| `design_system_markdown`       | `/api/admin/design-system.md`                          | none                                                                                    | markdown text (not JSON)                                              | `config.design.queried`                                              |
| `design_system_specimen_rows`  | `/api/admin/design-system/specimen-rows`               | `rows`, `page`, `limit`                                                                 | `specimenRowsResponseSchema`                                          | none                                                                 |
| `design_system_specimen_graph` | `/api/admin/design-system/specimen-graph`              | none                                                                                    | `specimenGraphResponseSchema`                                         | none                                                                 |
| `design_system_shares_list`    | `/api/admin/design-system/shares`                      | none                                                                                    | `designSystemSharesResponseSchema`                                    | none                                                                 |
| `design_system_tokens`         | `/api/admin/design-system/tokens`                      | `group`                                                                                 | `designTokenFacetResponseSchema`                                      | none                                                                 |
| `design_system_guidance`       | `/api/admin/design-system/guidance`                    | `kind`, `label`                                                                         | `guidanceListResponseSchema`                                          | none                                                                 |
| `design_system_coverage`       | `/api/admin/design-system/coverage`                    | `key`                                                                                   | `designCoverageResponseSchema`                                        | none                                                                 |
| `design_system_exports`        | `/api/admin/design-system/exports`                     | none                                                                                    | `designSystemExportsResponseSchema`                                   | none                                                                 |
| `design_system_usage`          | `/api/admin/design-system/usage`                       | `subject`, `name`                                                                       | `usageResponseSchema`                                                 | none                                                                 |
| `design_system_brand`          | `/api/admin/design-system/brand`                       | none                                                                                    | `brandFacetResponseSchema`                                            | none                                                                 |
| `design_system_zones`          | `/api/admin/design-system/zones`                       | none                                                                                    | `designZonesResponseSchema`                                           | none                                                                 |
| `design_system_type_ladder`    | `/api/admin/design-system/type-ladder`                 | none                                                                                    | `typeLadderResponseSchema`                                            | none                                                                 |
| `design_system_bundle`         | `/api/admin/design-system/bundle`                      | `pages`                                                                                 | `designSystemBundleManifestSchema`                                    | `config.design.queried`                                              |
| `design_system_bundle_file`    | `/api/admin/design-system/bundle/file`                 | `path`                                                                                  | one text file of the bundle                                           | none (`-026`)                                                        |
| `design_system_css`            | `/api/admin/design-system.css`                         | none                                                                                    | stylesheet text                                                       | `config.design.queried`                                              |
| `component_types_list`         | `/api/admin/schema/component-types`                    | none                                                                                    | `componentTypeListResponseSchema`                                     | `config.design.queried`                                              |
| `component_type_read`          | `/api/admin/schema/component-types/:type`              | `type`, `routesLimit`                                                                   | `componentTypeDetailSchema`                                           | none                                                                 |
| `component_type_options`       | `/api/admin/schema/component-types/:type/options`      | `type`, `group`                                                                         | `componentTypeOptionsResponseSchema`                                  | none                                                                 |
| `field_types_list`             | `/api/admin/schema/field-types`                        | none                                                                                    | `fieldTypeListResponseSchema`                                         | none                                                                 |
| `templates_list`               | `/api/admin/templates`                                 | none                                                                                    | `adminTemplatesResponseSchema`                                        | none                                                                 |
| `template_preview_read`        | `/api/admin/templates/preview`                         | `path`                                                                                  | `adminTemplatePreviewResponseSchema`                                  | none                                                                 |
| `report_request_read`          | `/api/admin/reports/requests/:requestId`               | `requestId`                                                                             | `reportAddressResponseSchema`                                         | none                                                                 |
| `report_run_read`              | `/api/admin/reports/runs/:runId`                       | `runId`                                                                                 | `reportAddressResponseSchema`                                         | none                                                                 |
| `report_installation_read`     | `/api/admin/reports/installation`                      | none                                                                                    | `reportInstallationResponseSchema`                                    | none                                                                 |
| `report_latest_read`           | `/api/admin/reports/latest`                            | none                                                                                    | `reportLatestResponseSchema`                                          | none                                                                 |
| `signature_requests_list`      | `/api/admin/signatures`                                | `q`                                                                                     | `adminSignatureRequestsResponseSchema`                                | none                                                                 |

**Not mirrored.** `GET /api/admin/design-system.zip` answers a binary archive, which a tool result cannot carry; the bundle is mirrored by its manifest and its per-file read instead, which together reach every text file the zip holds. `GET /api/admin/connections/:name/callback` is a GET only because an OAuth provider redirects the browser there; it exchanges a code and stores a token, so it is an action. Every non-GET admin route (uploads, link and share mutations, connection authorize and disconnect, automation pause, resume and retry, invitation resend and revoke, the transform-cache purge) is an action too. Actions over MCP wait for a separate decision.

**The bundle reads are audited as handovers, not file by file**. The bundle manifest read and the stylesheet read each write one `config.design.queried` event, as the zip download does over HTTP. The bundle file read writes none, over MCP as over HTTP: an assistant walks the files of a bundle it was already handed through the manifest read, and one row per file would bury the handover that matters (`APP-AI-MCP-ADMINP-DESIGN-SYSTEM-026`, and `US-ADMIN-DESIGN-SYSTEM-EXPORT` for the HTTP half).

### Decisions settled by this file (DEC-292)

1. **Parity is per route, and the contract is mechanical.** Every admin GET route that reads has exactly one tool, and every tool has a route. The E2E half lives in `every-admin-read-has-a-tool.spec.ts`; the static half is a drift gate over the admin read registry the routes and the tools both consume. A route is excluded by being classified an action in that registry, never by an ignore list.
2. **Names are listed, not derived.** A collection is `<plural>_list`, one item addressed by a path parameter is `<singular>_read`, and a whole-instance document keeps its route's noun (`users_overview`, `organisation_graph`, `config_version`). The inventory above is the authority.
3. **Formats follow the route.** A route answering text (the markdown export, the CSV export) is mirrored by a tool answering that text, byte for byte. A route offering `?format=csv` beside JSON (the users directory) is mirrored in JSON only: the format is a rendering of the same read, not another read.
4. **Redaction parity, never a second redactor.** A tool answers what its route answers, so whatever the route withholds the tool withholds: invitation tokens, connection tokens and credentials, resolved environment values, literal credentials in the reflected config, share tokens and URLs, link passwords, submission bodies unless revealed. The body-reveal argument follows the route's own rule (`ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED`, admin tier) and writes the same critical reveal event. Parity reaches the tool-call ledger (DEC-312): a tool's ledger row records the answer's size, never the answer, and keeps only number and boolean argument values, so a revealed body, an export or a directory row is not copied into a table the reveal gate does not guard (`server-audit.md`, `APP-AI-MCP-AUDIT-016`).
5. **An audit event written over MCP says so.** A parity read writes the action and resource its route writes, stamped `transport: mcp`, so an operator reading the trail can tell an assistant's read from a browser's. Routes that write no event are mirrored by tools that write none; whether they should is a question for the route.
6. **Refusals mirror the route's.** A `404` route answer becomes a not-found tool error, identical for an unknown and a malformed value; a `400` becomes an invalid-arguments error; a route's named refusal (`body-capture-disabled`) is carried in the error. No refusal carries data the caller could not otherwise read.

### HTTP behaviour the routes share

A route and its tool go through one read definition, so the routes answer as consistently as the tools.

1. **A malformed form name is `404`.** `GET /api/admin/forms/:formName` and the routes under it give the same `404` to a name that cannot be a form name and to a well-formed unknown one, as decision 6 requires of the tools.
2. **`GET /api/admin/invitations` is behind the admin-tier guard.** It answers `404` to an anonymous or lesser caller, like every other `/api/admin/*` route, before any handler runs.
3. **A read that sets no `Cache-Control` answers `no-store`.** Admin answers are operational data about one instance and must not be kept by a browser or an intermediary. A route that sets its own header keeps it.
4. **A failed store read is answered through the sanitised error response.** The database's own text never reaches the caller.
5. **The OpenAPI document carries one operation per admin read**, so the published contract lists every read a tool mirrors.

---

## US-AI-MCP-SERVER-ADMIN-PARITY-CONTRACT: Every admin read has a tool

**As a** developer or operator connecting my AI assistant to Sovrium with an admin credential,
**I want to** be able to ask through MCP anything the operator console can read,
**so that** no admin read is reachable from the browser and missing from my assistant, now or after the next admin page is added.

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                        | Status |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-MCP-ADMINP-CONTRACT-001        | Every admin GET route that reads has exactly one MCP admin read tool, and an admin credential is offered exactly that family — read-only, and no action among it | ✅     |
| APP-AI-MCP-ADMINP-CONTRACT-002        | The console tools listing answers the whole admin read family under the admin category, counted                                                                  | ✅     |
| APP-AI-MCP-ADMINP-CONTRACT-003        | With `MCP_EXPOSE_INTERNALS=false` no admin read tool of any area is offered or callable, admins included                                                         | ✅     |
| APP-AI-MCP-ADMINP-CONTRACT-004        | A table whose tools would answer to any admin read tool name refuses the boot and names the table                                                                | ✅     |
| APP-AI-MCP-ADMINP-CONTRACT-005        | A read of every area writes its tool-call ledger row with the admin role, and none with the ledger off                                                           | ✅     |
| APP-AI-MCP-ADMINP-CONTRACT-REGRESSION | Every admin read route has exactly one read-only tool, gated as one family and recorded in the ledger (regression)                                               | ✅     |

### Implementation References

- **Mirrored routes**: every `GET /api/admin/*` chained in `src/presentation/api/admin/routes.ts`, plus `src/presentation/api/auth/admin-invitation-lifecycle-routes.ts`
- **Listing category**: `src/domain/models/api/admin/mcp/tools.ts` (`admin`)
- **Gate**: `scripts/drift/check-admin-mcp-parity-drift.ts`, a two-direction drift check of the admin read registry against the MCP admin read tools

---

## US-AI-MCP-SERVER-ADMIN-PARITY-PEOPLE: People and access reads

**As a** developer or operator connecting my AI assistant with an admin credential,
**I want to** ask who uses the instance, who is invited, which roles exist, who can reach what, and what the audit trail recorded,
**so that** I can review access from my assistant with the same answers the console's people pages give.

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                                   | Status |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-MCP-ADMINP-PEOPLE-001          | An admin credential is offered the people and access read tools, each read-only                                                                                                                             | ✅     |
| APP-AI-MCP-ADMINP-PEOPLE-002          | The users overview counts the people of the instance, in the users overview shape                                                                                                                           | ✅     |
| APP-AI-MCP-ADMINP-PEOPLE-003          | The users list finds a person by name and echoes the applied search, in the directory shape                                                                                                                 | ✅     |
| APP-AI-MCP-ADMINP-PEOPLE-004          | The invitations list answers a pending invitation with its role and issuer, and never its token                                                                                                             | ✅     |
| APP-AI-MCP-ADMINP-PEOPLE-005          | The roles list answers the assignable roles exactly as the roles endpoint answers them                                                                                                                      | ✅     |
| APP-AI-MCP-ADMINP-PEOPLE-006          | The organisation graph answers who can reach which resource, in the organisation graph shape                                                                                                                | ✅     |
| APP-AI-MCP-ADMINP-PEOPLE-007          | The audit log list answers the admin trail filtered by action, and reading it records nothing                                                                                                               | ✅     |
| APP-AI-MCP-ADMINP-PEOPLE-008          | A member or viewer credential is not offered the people reads, and calling one by name is refused without a person in the answer                                                                            | ✅     |
| APP-AI-MCP-ADMINP-PEOPLE-009          | The users overview writes the event its endpoint writes, stamped as an MCP read, and the other people reads write none                                                                                      | ✅     |
| APP-AI-MCP-ADMINP-PEOPLE-REGRESSION   | An admin reviews who has access over MCP while member and viewer credentials see none of it (regression)                                                                                                    | ✅     |
| APP-AI-MCP-ADMINP-PEOPLE-010          | The users overview counts each person under the role they hold — a viewer as a viewer — and a pending invitation apart, as the endpoint counts them                                                         | ✅     |
| APP-AI-MCP-ADMINP-PEOPLE-REGRESSION-2 | An admin reviews over MCP who holds which role while an invitation is still pending (regression)                                                                                                            | [x]    |
| APP-AI-MCP-ADMINP-PEOPLE-011          | On the SQLite engine, the audit log tool answers a role change with its details (the previous and the new role) as an object, as it does on PostgreSQL — never a "Failed to build audit-log response" error | ✅     |
| APP-AI-MCP-ADMINP-PEOPLE-REGRESSION-3 | An admin reads a role change through the audit log tool on SQLite (regression)                                                                                                                              | ✅     |

The overview counts accounts per role the app can assign, beside the accounts no role recognises and the invitations nobody has accepted (DEC-319, `docs/user-stories/as-business-admin/admin/users/overview.md`). The tool answers the route's body.

### Implementation References

- **Routes**: `src/presentation/api/admin/users-routes.ts`, `organisation-routes.ts`, `audit-log-routes.ts`, `src/presentation/api/auth/admin-invitation-lifecycle-routes.ts`; the assignable roles are the `src/application/use-cases/admin/roles-read-operations.ts` registry entry, mounted by `src/presentation/api/admin/read-operation-routes.ts`
- **Wire contracts**: `src/domain/models/api/admin/users/`, `invitations/lifecycle.ts`, `organisation/graph.ts`, `audit-log/entry.ts`

---

## US-AI-MCP-SERVER-ADMIN-PARITY-AGENTS: Agent conversation reads

**As a** developer or operator connecting my AI assistant with an admin credential,
**I want to** list the instance's agents, their conversations and the messages of one conversation,
**so that** I can review what an agent was asked and answered without opening the console.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                           | Status |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-MCP-ADMINP-AGENTS-001        | An admin credential is offered the agent and agent conversation read tools, each read-only                                          | ✅     |
| APP-AI-MCP-ADMINP-AGENTS-002        | The agents list answers every declared agent and the one built-in system agent, in the agents list shape                            | ✅     |
| APP-AI-MCP-ADMINP-AGENTS-003        | The conversations list answers one agent's conversations newest first with their message counts, and narrows by a title word        | ✅     |
| APP-AI-MCP-ADMINP-AGENTS-004        | Reading one conversation answers its header and every message in order, in the conversation detail shape                            | ✅     |
| APP-AI-MCP-ADMINP-AGENTS-005        | An unknown agent, a malformed one and a conversation of another agent get the same not-found error, and no detail event             | ✅     |
| APP-AI-MCP-ADMINP-AGENTS-006        | A member or viewer credential is not offered the agent reads, and calling one by name is refused without a transcript in the answer | ✅     |
| APP-AI-MCP-ADMINP-AGENTS-007        | Each agent read writes the event its endpoint writes, stamped as an MCP read, naming what was read                                  | ✅     |
| APP-AI-MCP-ADMINP-AGENTS-REGRESSION | An admin reads what an agent was asked over MCP while member and viewer credentials see none of it (regression)                     | ✅     |

### Implementation References

- **Route**: `src/presentation/api/admin/agents-routes.ts`; use-case `src/application/use-cases/admin/agent-conversations.ts`
- **Wire contracts**: `src/domain/models/api/admin/agents/list.ts`, `agents/conversations.ts`

---

## US-AI-MCP-SERVER-ADMIN-PARITY-FORMS: Form and submission reads

**As a** developer or operator connecting my AI assistant with an admin credential,
**I want to** list my forms, read their submissions, their analytics and their export,
**so that** I can triage incoming requests from my assistant under the same privacy rules the console applies.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                         | Status |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-MCP-ADMINP-FORMS-001        | An admin credential is offered the six form and submission read tools, each read-only                                             | ✅     |
| APP-AI-MCP-ADMINP-FORMS-002        | The forms list answers every declared form in config order, in the forms list shape                                               | ✅     |
| APP-AI-MCP-ADMINP-FORMS-003        | Reading one form answers that form with its operator envelope, in the form detail shape                                           | ✅     |
| APP-AI-MCP-ADMINP-FORMS-004        | The submissions list answers one form's submissions newest first, without their bodies, and narrows by status                     | ✅     |
| APP-AI-MCP-ADMINP-FORMS-005        | Reading one submission answers it without its body, and asking to reveal the body is refused while body capture is off            | ✅     |
| APP-AI-MCP-ADMINP-FORMS-006        | Where body capture is allowed, revealing a submission answers its body and writes the critical reveal event                       | ✅     |
| APP-AI-MCP-ADMINP-FORMS-007        | The form analytics answer what the analytics endpoint answers, and a form that opted out of analytics answers that it opted out   | ✅     |
| APP-AI-MCP-ADMINP-FORMS-008        | The submissions export answers the same CSV the export endpoint answers, one row per submission                                   | ✅     |
| APP-AI-MCP-ADMINP-FORMS-009        | An unknown form, a malformed one, an unknown submission and a submission of another form get the same not-found error             | ✅     |
| APP-AI-MCP-ADMINP-FORMS-010        | A member or viewer credential is not offered the form reads, and calling one by name is refused without a submitter in the answer | ✅     |
| APP-AI-MCP-ADMINP-FORMS-011        | Each form read writes the event its endpoint writes, stamped as an MCP read, naming the form or submission read                   | ✅     |
| APP-AI-MCP-ADMINP-FORMS-REGRESSION | An admin triages contact form submissions over MCP while member and viewer credentials see none of it (regression)                | ✅     |

### Implementation References

- **Routes**: `src/presentation/api/admin/forms-routes.ts`; read operations in `src/application/use-cases/admin/forms-read-operations.ts` (catalog, detail, submissions, export) and `forms-analytics-read-operations.ts`; use-case `src/application/use-cases/admin/forms-overview.ts`
- **Wire contracts**: `src/domain/models/api/admin/forms/`

---

## US-AI-MCP-SERVER-ADMIN-PARITY-BUCKETS: Bucket and file reads

**As a** developer or operator connecting my AI assistant with an admin credential,
**I want to** list my storage buckets, their totals and the files inside one,
**so that** I can audit what the instance stores from my assistant.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                           | Status |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-MCP-ADMINP-BUCKETS-001        | An admin credential is offered the bucket and file read tools, each read-only, and no upload                                        | ✅     |
| APP-AI-MCP-ADMINP-BUCKETS-002        | The buckets list answers every declared bucket with its file count and stored bytes, in the buckets list shape                      | ✅     |
| APP-AI-MCP-ADMINP-BUCKETS-003        | The buckets overview answers the storage totals and a bucketed upload series, in the buckets overview shape                         | ✅     |
| APP-AI-MCP-ADMINP-BUCKETS-004        | The file list answers one bucket's files sorted as asked, and narrows by type and by a word of the name                             | ✅     |
| APP-AI-MCP-ADMINP-BUCKETS-005        | An undeclared bucket and a malformed bucket name get the same not-found error, and no files event                                   | ✅     |
| APP-AI-MCP-ADMINP-BUCKETS-006        | A member or viewer credential is not offered the bucket reads, and calling one by name is refused without a file name in the answer | ✅     |
| APP-AI-MCP-ADMINP-BUCKETS-007        | Each bucket read writes the event its endpoint writes, stamped as an MCP read, naming the bucket read                               | ✅     |
| APP-AI-MCP-ADMINP-BUCKETS-REGRESSION | An admin audits storage over MCP while member and viewer credentials see none of it (regression)                                    | ✅     |

### Implementation References

- **Route**: `src/presentation/api/admin/buckets-routes.ts`; use-case `src/application/use-cases/admin/bucket-files.ts`
- **Wire contracts**: `src/domain/models/api/admin/buckets/`

---

## US-AI-MCP-SERVER-ADMIN-PARITY-LINKS-CONNECTIONS: Link and connection reads

**As a** developer or operator connecting my AI assistant with an admin credential,
**I want to** list my short links and my external connections and read one of each,
**so that** I can check campaigns and integrations from my assistant without a secret ever leaving the server.

### Acceptance Criteria

| Spec ID                                        | Criterion                                                                                                                | Status |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AI-MCP-ADMINP-LINKS-CONNECTIONS-001        | An admin credential is offered the four link and connection read tools, each read-only, and no link or connection action | ✅     |
| APP-AI-MCP-ADMINP-LINKS-CONNECTIONS-002        | The links list answers every declared link with its state, and narrows by tag and by state                               | ✅     |
| APP-AI-MCP-ADMINP-LINKS-CONNECTIONS-003        | Reading one link answers its targets and tracking parameters, and an unknown slug is not found                           | ✅     |
| APP-AI-MCP-ADMINP-LINKS-CONNECTIONS-004        | The connections list answers each runtime connection with its token count and status, and never a token or a credential  | ✅     |
| APP-AI-MCP-ADMINP-LINKS-CONNECTIONS-005        | Reading one connection answers its per-user token status, and never a token or a credential                              | ✅     |
| APP-AI-MCP-ADMINP-LINKS-CONNECTIONS-006        | An unknown connection id and a malformed one get the same not-found error, and no detail event                           | ✅     |
| APP-AI-MCP-ADMINP-LINKS-CONNECTIONS-007        | A member or viewer credential is not offered the link and connection reads, and calling one by name is refused           | ✅     |
| APP-AI-MCP-ADMINP-LINKS-CONNECTIONS-008        | The connection reads write the events their endpoints write, stamped as MCP reads, and the link reads write none         | ✅     |
| APP-AI-MCP-ADMINP-LINKS-CONNECTIONS-REGRESSION | An admin checks links and integrations over MCP without a secret leaving the server (regression)                         | ✅     |

### Implementation References

- **Routes**: `src/presentation/api/admin/links-routes.ts`, `connections-routes.ts`; use-case `src/application/use-cases/admin/connections.ts`
- **Wire contracts**: `src/domain/models/api/admin/links/`, `connections/connections.ts`

---

## US-AI-MCP-SERVER-ADMIN-PARITY-CONFIG: Configuration and release reads

**As a** developer or operator connecting my AI assistant with an admin credential,
**I want to** ask what configuration the instance runs, what changed at each boot, which decisions shaped it and which variables it reads,
**so that** I can answer "what is this instance running?" from my assistant — without the assistant being able to change any of it.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                             | Status |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-MCP-ADMINP-CONFIG-001        | An admin credential is offered the eleven configuration and release read tools, each read-only                                                        | ✅     |
| APP-AI-MCP-ADMINP-CONFIG-002        | The releases list answers the boot ledger, its first boot marked current with the app version                                                         | ✅     |
| APP-AI-MCP-ADMINP-CONFIG-003        | Reading one release by its config hash or its id answers the same boot, and an unknown or malformed hash is not found                                 | ✅     |
| APP-AI-MCP-ADMINP-CONFIG-004        | The decisions list answers every declared decision with its status, and the tally by status                                                           | ✅     |
| APP-AI-MCP-ADMINP-CONFIG-005        | The config schema reflects the running app, and never answers a literal credential it holds                                                           | ✅     |
| APP-AI-MCP-ADMINP-CONFIG-006        | The environment viewer answers that a declared variable is set and where from, and never its value                                                    | ✅     |
| APP-AI-MCP-ADMINP-CONFIG-007        | The instance facts answer the tables, the API key support and the tool counts of the instance                                                         | ✅     |
| APP-AI-MCP-ADMINP-CONFIG-008        | The console tools listing answers what the tools endpoint answers, narrowed by category, and refuses an unknown category                              | ✅     |
| APP-AI-MCP-ADMINP-CONFIG-009        | The config reflection answers the app as JSON with its declaration counts, and no credential                                                          | ✅     |
| APP-AI-MCP-ADMINP-CONFIG-010        | The declarations list answers the declarations of one family, and an unknown family is refused                                                        | ✅     |
| APP-AI-MCP-ADMINP-CONFIG-011        | The config version answers the engine version, runtime and start time the version endpoint answers                                                    | ✅     |
| APP-AI-MCP-ADMINP-CONFIG-012        | A member or viewer credential is not offered the configuration reads, and calling one by name is refused without a credential in the answer           | ✅     |
| APP-AI-MCP-ADMINP-CONFIG-013        | The schema, environment and version reads write the events their endpoints write, stamped as MCP reads, and the eight others write none               | ✅     |
| APP-AI-MCP-ADMINP-CONFIG-014        | The instance facts answer the engine version and its release status as the endpoint does, and a member or viewer credential is refused without either | ✅     |
| APP-AI-MCP-ADMINP-CONFIG-REGRESSION | An admin inspects what the instance runs over MCP without a credential leaving the server (regression)                                                | ✅     |

### Implementation References

- **Routes**: read operations in `src/application/use-cases/admin/release-read-operations.ts`, `config-read-operations.ts`, `developer-read-operations.ts`, mounted by `src/presentation/api/admin/read-operation-routes.ts`; `overview-routes.ts` (`/config/version`)
- **Wire contracts**: `src/domain/models/api/admin/releases/`, `decisions/`, `config/`, `env/`, `instance/`, `mcp/`

---

## US-AI-MCP-SERVER-ADMIN-PARITY-CONSOLE: Console overview reads

**As a** developer or operator connecting my AI assistant with an admin credential,
**I want to** read the instance's overview, what needs attention, the global search, the footprint, the storage status and the tables overview,
**so that** my assistant can take the pulse of the instance the way the console's home page does.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                     | Status |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-MCP-ADMINP-CONSOLE-001        | An admin credential is offered the six console overview read tools, each read-only, and no cache purge                                        | ✅     |
| APP-AI-MCP-ADMINP-CONSOLE-002        | The overview answers the live record count and the user count, in the overview shape                                                          | ✅     |
| APP-AI-MCP-ADMINP-CONSOLE-003        | The attention report leaves an unset optional variable unflagged, counts the declared fields, and answers what the attention endpoint answers | ✅     |
| APP-AI-MCP-ADMINP-CONSOLE-004        | The global search finds a record by its label and echoes the query, in the search shape                                                       | ✅     |
| APP-AI-MCP-ADMINP-CONSOLE-005        | The footprint overview answers the eco posture the operator set, in the footprint shape                                                       | ✅     |
| APP-AI-MCP-ADMINP-CONSOLE-006        | The storage status answers the active storage provider exactly as the storage endpoint does                                                   | ✅     |
| APP-AI-MCP-ADMINP-CONSOLE-007        | The tables overview answers each table's row count and the period writes, in the tables overview shape                                        | ✅     |
| APP-AI-MCP-ADMINP-CONSOLE-008        | A member or viewer credential is not offered the console reads, and calling one by name is refused                                            | ✅     |
| APP-AI-MCP-ADMINP-CONSOLE-009        | The tables overview writes the event its endpoint writes, stamped as an MCP read, and the five other console reads write none                 | ✅     |
| APP-AI-MCP-ADMINP-CONSOLE-REGRESSION | An admin takes the pulse of the instance over MCP while member and viewer credentials see none of it (regression)                             | ✅     |

### Implementation References

- **Read operations**: `src/application/use-cases/admin/console-read-operations.ts` (all six console reads, footprint and tables overview included; one definition serves the route and the tool), mounted by `src/presentation/api/admin/overview-routes.ts`
- **Bodies**: `src/presentation/api/admin/footprint-overview.ts` (footprint), `src/application/use-cases/admin/tables-overview.ts` (`buildTablesOverview`)
- **Wire contracts**: `src/domain/models/api/admin/overview/`, `search/`, `footprint/`, `storage/status.ts`, `tables/`

---

## US-AI-MCP-SERVER-ADMIN-PARITY-DESIGN-SYSTEM: Design system reads

**As a** developer or operator connecting my AI assistant with an admin credential,
**I want to** read my design system — its token document in either colour mode, its markdown export, its portable bundle file by file, its stylesheet, its tokens, guidance, coverage, usage, brand, zones and type ladder, and the component and field type catalogues,
**so that** my assistant can write pages and copy that follow the design system the console describes.

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                   | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-MCP-ADMINP-DESIGN-SYSTEM-001        | An admin credential is offered the sixteen design system read tools, each read-only, and no share action                                    | ✅     |
| APP-AI-MCP-ADMINP-DESIGN-SYSTEM-002        | The design system document answers the token document the export endpoint answers, and its flat rows on request                             | ✅     |
| APP-AI-MCP-ADMINP-DESIGN-SYSTEM-003        | The design system markdown answers the markdown export byte for byte                                                                        | ✅     |
| APP-AI-MCP-ADMINP-DESIGN-SYSTEM-004        | The specimen rows answer the capped and paged fixture the specimen endpoint answers                                                         | ✅     |
| APP-AI-MCP-ADMINP-DESIGN-SYSTEM-005        | The shares list answers each live public share by id and date, and never its link                                                           | ✅     |
| APP-AI-MCP-ADMINP-DESIGN-SYSTEM-006        | The tokens read answers the resolved colour tokens and marks the ones the operator declared                                                 | ✅     |
| APP-AI-MCP-ADMINP-DESIGN-SYSTEM-007        | The guidance read answers the declared voice rules of one kind, and an unknown kind is refused                                              | ✅     |
| APP-AI-MCP-ADMINP-DESIGN-SYSTEM-008        | The coverage read answers which design layers the operator declared and which run on defaults                                               | ✅     |
| APP-AI-MCP-ADMINP-DESIGN-SYSTEM-009        | The exports read answers the size of each export, measured against the markdown it hands over                                               | ✅     |
| APP-AI-MCP-ADMINP-DESIGN-SYSTEM-010        | The usage read answers the routes that write a component type, nested ones included                                                         | ✅     |
| APP-AI-MCP-ADMINP-DESIGN-SYSTEM-011        | The brand read answers the declared logo in its light and dark variants                                                                     | ✅     |
| APP-AI-MCP-ADMINP-DESIGN-SYSTEM-012        | The zones read answers each declared route zone and whether it overrides the app voice                                                      | ✅     |
| APP-AI-MCP-ADMINP-DESIGN-SYSTEM-013        | The type ladder read answers the type scale steps the type ladder endpoint answers                                                          | ✅     |
| APP-AI-MCP-ADMINP-DESIGN-SYSTEM-014        | The class provenance read is not offered, and calling it by name is refused as an unknown tool                                              | ✅     |
| APP-AI-MCP-ADMINP-DESIGN-SYSTEM-015        | The component types list answers the catalogue with its categories                                                                          | ✅     |
| APP-AI-MCP-ADMINP-DESIGN-SYSTEM-016        | Reading one component type answers its catalogue entry and the routes of this app that write it                                             | ✅     |
| APP-AI-MCP-ADMINP-DESIGN-SYSTEM-017        | The component type options answer the options a type takes, counted                                                                         | ✅     |
| APP-AI-MCP-ADMINP-DESIGN-SYSTEM-018        | The field types list answers every table field type                                                                                         | ✅     |
| APP-AI-MCP-ADMINP-DESIGN-SYSTEM-019        | An uncatalogued component type and a malformed one get the same not-found error from the type and options reads                             | ✅     |
| APP-AI-MCP-ADMINP-DESIGN-SYSTEM-020        | A member or viewer credential is not offered the design system reads, and calling one by name is refused                                    | ✅     |
| APP-AI-MCP-ADMINP-DESIGN-SYSTEM-021        | The two exports and the component catalogue write the event their endpoints write, stamped as MCP reads, and the thirteen others write none | ✅     |
| APP-AI-MCP-ADMINP-DESIGN-SYSTEM-022        | The design system document takes a mode and answers the dark document the export endpoint answers                                           | ✅     |
| APP-AI-MCP-ADMINP-DESIGN-SYSTEM-023        | The bundle read answers the bundle manifest the bundle endpoint answers, and is offered read-only to an admin alone                         | ✅     |
| APP-AI-MCP-ADMINP-DESIGN-SYSTEM-024        | The bundle file read answers one text file byte for byte, and a binary file and a climbing path get the same not-found error                | ✅     |
| APP-AI-MCP-ADMINP-DESIGN-SYSTEM-025        | The stylesheet read answers the theme CSS the stylesheet endpoint answers, byte for byte                                                    | ✅     |
| APP-AI-MCP-ADMINP-DESIGN-SYSTEM-026        | The bundle and stylesheet reads write the event their endpoints write, stamped as MCP reads, and the bundle file read writes none           | ✅     |
| APP-AI-MCP-ADMINP-DESIGN-SYSTEM-REGRESSION | An assistant reads the operator's design system over MCP while member and viewer credentials see none of it (regression)                    | ✅     |

### Implementation References

- **Routes**: read operations in `src/application/use-cases/design/read-operations.ts`, `design/specimen-share-read-operations.ts` (specimen rows and the share list) and `src/application/use-cases/admin/schema-read-operations.ts`, mounted by `src/presentation/api/admin/read-operation-routes.ts`; the share writes stay in `src/presentation/api/admin/design-system-share-routes.ts`
- **Wire contracts**: `src/domain/models/api/admin/design-system/`

---

## Implementation References

- **Mirrored routes**: `src/presentation/api/admin/*-routes.ts`, `src/presentation/api/auth/admin-invitation-lifecycle-routes.ts`
- **Wire contracts reused**: `src/domain/models/api/admin/**`
- **Audit actions**: `src/domain/models/api/admin/audit-log/action-catalog.ts`; transport enum in `src/domain/models/api/admin/audit-log/entry.ts`
- **MCP dispatch**: `src/presentation/api/mcp/routes.ts`, and the admin-reads compiler `server-admin-reads.md` introduces
- **Sibling story**: `server-admin-reads.md` (automation reads, DEC-291)
- **Decision**: DEC-292
