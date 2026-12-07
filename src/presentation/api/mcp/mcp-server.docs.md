# Server Mode

> What becomes a tool once the server is running, who is offered each tool, and the risk hints a client reads before deciding whether to ask its user first.

An AI client connected to an account does what that account can do. Every table is a tool, under the same `permissions` as the records API.

```yaml
tables:
  - id: 1
    name: contacts
    fields:
      - { id: 1, name: full_name, type: single-line-text }
    permissions:
      read: authenticated
      create: [admin, member]
```

The operator still has to turn the server on (see **MCP Overview**). A member's AI client here lists and reads contacts and creates them; a viewer's only lists and reads them.

## The surfaces that become tools

| Surface            | Tool name                         | What it does                                                                               |
| ------------------ | --------------------------------- | ------------------------------------------------------------------------------------------ |
| User tables        | `{app}_{table}_{op}`              | Read, list, create, update and delete records                                              |
| Manual automations | `{app}_automation_{name}`         | Start an automation that has a manual trigger                                              |
| Admin internals    | `{app}_auth_*` / `{app}_system_*` | Read-only views of auth and system tables, newest first and filterable, admin role only    |
| Configuration      | `{app}_config_*`                  | Read-only views of the config, its findings, its schema and its run state, admin role only |
| Admin reads        | `{app}_admin_*`                   | The admin API's own reads, automation run history first; admin role only, audited          |

A table name keeps its capitals and hyphens, and any other character becomes `_`: `Open Deals` in an app named `crm` gives `crm_Open_Deals_list`. The app name drops a leading `@` the same way, so `@acme/sales` gives `acme_sales_…`.

Each tool also has a title, the name a client shows a person: `List Open Deals`, an automation's own `label` (else its name as words, `Archive record` for `archive-record`), `Console: list the audit log` for a console read. Titles are in the app's default language and renamed under `sovrium.mcpTool.*` in `languages.translations`.

An automation's tool is described by the automation's own `description`, so write it for the model: say when to start it. Its trigger's `requiredRole` decides who is offered it.

```yaml
automations:
  - name: send-quarterly-report
    description: Email the quarterly sales report to the board. Use it once a quarter.
    trigger: { type: manual, label: Send the quarterly report, requiredRole: member } # admins only when omitted
    actions:
      - { name: remember, type: state, operator: set, props: { key: last_report, value: sent } }
```

A create, update or delete tool runs the same write as the records API. The table's webhooks and record automations fire for it as they do for a `POST`, `PATCH` or `DELETE`. A delete that a `restrict` link blocks is an error (`-32603`, data `{ "code": "CONFLICT" }`) carrying the records API's sentence, and the record stays.

:::details Which tools a credential is offered

- List and read tools appear only where the credential's records list would answer. Write tools appear only where the table's `permissions` admit that write, for a viewer as for any role.
- A table the credential may neither read nor write offers no tool. A table held in an outside database offers none.
- A write tool names no field: it takes a `data` object, and field rules apply at call time. A read omits fields the caller may not read, and a write to such a field is refused.
- An automation's tool is offered to exactly the accounts that may start it by name: its trigger's `requiredRole` (admins when unset), narrowed by `permissions.trigger`. A switched-off or paused automation is not offered.
- An action template is never a tool. To let an AI client run one, call it from an automation with a manual trigger.
- A read-only API key or a read-only OAuth connection is offered only the tools that change nothing, so no automation.
- The console tools (internals, configuration, admin reads) are listed to an OAuth connection only when it holds the `console` scope.
- Calling a tool the credential is not offered answers `-32601 Tool not found`, the same as a tool that does not exist.
- A tool name is at most 64 characters. A longer one is cut, and ends in a short hash of the full name followed by its operation, the same on every start.
- A run that outlasts the request returns `{ runId, status, message }`, with `status` `queued` or `running`. Read it later with `{app}_admin_automation_run_read` or `GET /api/automations/runs/{runId}`.

:::

## Risk hints

Each tool carries the protocol's hints, so a client knows whether to run a call silently or ask its user first. They follow what the tool does, and no config value changes them:

| Tool                | `readOnlyHint` | `destructiveHint` | `idempotentHint` |
| ------------------- | -------------- | ----------------- | ---------------- |
| list, read          | `true`         | `false`           | `true`           |
| create              | `false`        | `false`           | `false`          |
| update, delete      | `false`        | `true`            | `true`           |
| a manual automation | `false`        | `true`            | `false`          |

## The configuration tools

Every instance has exactly four: `{app}_config_read`, `{app}_config_validate`, `{app}_config_schema` and `{app}_config_status`. They are reads, offered to admins only. **Your Config over MCP** describes what each returns.

`{app}_config_read` redacts declared secrets. `{app}_config_validate` reports problems without quoting the rejected value, except a name checked against a closed list, such as an unknown component `type`.

:::details When a table name is refused at boot

- A table named `config` compiles to `{app}_config_read`, so the server refuses to start: `MCP tool-name collision: the table 'config' compiles to 'crm_config_read'…`. Rename the table.
- A table whose tool would take an admin read tool's name, such as `admin_automation_runs` with `list`, is refused the same way.
- Table names starting with `auth_` or `system_` are refused, judged on the stored name (`System Activity Logs` counts as `system_activity_logs`).
- Only exact names are reserved. `config_backup` and `admin_notes` are ordinary tables.
- These checks run only when the route mounts: `MCP_ENABLED=true` on the default transport.

:::

## The admin read tools

Each admin read tool runs the same read as an admin endpoint, with the same filters and the same JSON body. They are offered to admin-tier credentials only.

"Which runs failed in the last hour?" is one call: `{app}_admin_automation_runs_list` with `status: "failed"` and `from` an hour ago. `q` searches the automation name and the failure message.

| Tool                                       | Same read as                                               | Arguments                                                                                               |
| ------------------------------------------ | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `{app}_admin_automation_runs_list`         | `GET /api/admin/automations/runs`                          | `status`, `automationName`, `triggerName`, `automationId`, `from`, `to`, `q`, `limit`, `cursor`, `page` |
| `{app}_admin_automation_run_read`          | `GET /api/admin/automations/runs/:runId`                   | `runId`                                                                                                 |
| `{app}_admin_automations_overview`         | `GET /api/admin/automations/overview`                      | `period`: `24h` (default), `7d` or `30d`                                                                |
| `{app}_admin_automations_catalog`          | `GET /api/admin/automations`                               | none                                                                                                    |
| `{app}_admin_releases_list`                | `GET /api/admin/releases`                                  | none                                                                                                    |
| `{app}_admin_release_read`                 | `GET /api/admin/releases/:hash`                            | `hash`: a config hash or a boot id                                                                      |
| `{app}_admin_decisions_list`               | `GET /api/admin/decisions`                                 | none                                                                                                    |
| `{app}_admin_config_schema`                | `GET /api/admin/config/schema`                             | none                                                                                                    |
| `{app}_admin_env_list`                     | `GET /api/admin/env`                                       | none                                                                                                    |
| `{app}_admin_config_version`               | `GET /api/admin/config/version`                            | none                                                                                                    |
| `{app}_admin_instance_read`                | `GET /api/admin/instance`                                  | `limit`                                                                                                 |
| `{app}_admin_mcp_tools_list`               | `GET /api/admin/mcp/tools`                                 | `category`: `table`, `automation` or `admin`                                                            |
| `{app}_admin_config_reflection`            | `GET /api/admin/config/reflection`                         | none                                                                                                    |
| `{app}_admin_config_declarations_list`     | `GET /api/admin/config/declarations`                       | `family`                                                                                                |
| `{app}_admin_overview_read`                | `GET /api/admin/overview`                                  | none                                                                                                    |
| `{app}_admin_attention_read`               | `GET /api/admin/attention`                                 | none                                                                                                    |
| `{app}_admin_search`                       | `GET /api/admin/search`                                    | `q`                                                                                                     |
| `{app}_admin_footprint_overview`           | `GET /api/admin/footprint/overview`                        | none                                                                                                    |
| `{app}_admin_storage_status`               | `GET /api/admin/storage/status`                            | none                                                                                                    |
| `{app}_admin_tables_overview`              | `GET /api/admin/tables/overview`                           | `period`: `24h` (default), `7d` or `30d`                                                                |
| `{app}_admin_design_system_json`           | `GET /api/admin/design-system.json`                        | `flat`: `true` for the tokens as rows; `mode`: `light` (default) or `dark`                              |
| `{app}_admin_design_system_markdown`       | `GET /api/admin/design-system.md`                          | none: answers the markdown text                                                                         |
| `{app}_admin_design_system_specimen_rows`  | `GET /api/admin/design-system/specimen-rows`               | `rows`: `0` for the empty state, `page`, `limit`                                                        |
| `{app}_admin_design_system_specimen_graph` | `GET /api/admin/design-system/specimen-graph`              | none                                                                                                    |
| `{app}_admin_design_system_shares_list`    | `GET /api/admin/design-system/shares`                      | none: never the share link                                                                              |
| `{app}_admin_design_system_tokens`         | `GET /api/admin/design-system/tokens`                      | `group`                                                                                                 |
| `{app}_admin_design_system_guidance`       | `GET /api/admin/design-system/guidance`                    | `kind`, `label`                                                                                         |
| `{app}_admin_design_system_coverage`       | `GET /api/admin/design-system/coverage`                    | `key`                                                                                                   |
| `{app}_admin_design_system_exports`        | `GET /api/admin/design-system/exports`                     | none                                                                                                    |
| `{app}_admin_design_system_usage`          | `GET /api/admin/design-system/usage`                       | `subject`, `name`                                                                                       |
| `{app}_admin_design_system_brand`          | `GET /api/admin/design-system/brand`                       | none                                                                                                    |
| `{app}_admin_design_system_zones`          | `GET /api/admin/design-system/zones`                       | none                                                                                                    |
| `{app}_admin_design_system_type_ladder`    | `GET /api/admin/design-system/type-ladder`                 | none                                                                                                    |
| `{app}_admin_design_system_provenance`     | `GET /api/admin/design-system/provenance`                  | `type`, `part`                                                                                          |
| `{app}_admin_design_system_bundle`         | `GET /api/admin/design-system/bundle`                      | none: the bundle manifest; the zip itself has no tool                                                   |
| `{app}_admin_design_system_bundle_file`    | `GET /api/admin/design-system/bundle/file`                 | `path`: one text file the manifest lists; not audited, the manifest read is                             |
| `{app}_admin_design_system_css`            | `GET /api/admin/design-system.css`                         | none: answers the theme stylesheet text                                                                 |
| `{app}_admin_component_types_list`         | `GET /api/admin/schema/component-types`                    | none                                                                                                    |
| `{app}_admin_component_type_read`          | `GET /api/admin/schema/component-types/:type`              | `type`, `routesLimit`                                                                                   |
| `{app}_admin_component_type_options`       | `GET /api/admin/schema/component-types/:type/options`      | `type`, `group`                                                                                         |
| `{app}_admin_field_types_list`             | `GET /api/admin/schema/field-types`                        | none                                                                                                    |
| `{app}_admin_links_list`                   | `GET /api/admin/links`                                     | `q`, `tag`, `source`, `state`, `include_archived`, `limit`, `cursor`                                    |
| `{app}_admin_link_read`                    | `GET /api/admin/links/:slug`                               | `slug`                                                                                                  |
| `{app}_admin_connections_list`             | `GET /api/admin/connections`                               | none                                                                                                    |
| `{app}_admin_connection_read`              | `GET /api/admin/connections/:id`                           | `id`                                                                                                    |
| `{app}_admin_buckets_list`                 | `GET /api/admin/buckets`                                   | `provider`, `limit`, `cursor`                                                                           |
| `{app}_admin_buckets_overview`             | `GET /api/admin/buckets/overview`                          | `period`: `24h` (default), `7d` or `30d`                                                                |
| `{app}_admin_bucket_files_list`            | `GET /api/admin/buckets/:bucketName/files`                 | `bucketName`, `sort`, `order`, `type`, `q`, `limit`, `cursor`                                           |
| `{app}_admin_agents_list`                  | `GET /api/admin/agents`                                    | `limit`, `cursor`                                                                                       |
| `{app}_admin_agent_read`                   | `GET /api/admin/agents/:name`                              | `name`                                                                                                  |
| `{app}_admin_agent_conversations_list`     | `GET /api/admin/agents/:name/conversations`                | `name`, `from`, `to`, `q`, `userId`, `period`, `format`, `limit`, `cursor`                              |
| `{app}_admin_agent_conversation_read`      | `GET /api/admin/agents/:name/conversations/:id`            | `name`, `id`                                                                                            |
| `{app}_admin_forms_list`                   | `GET /api/admin/forms`                                     | `search`, `limit`, `cursor`                                                                             |
| `{app}_admin_form_read`                    | `GET /api/admin/forms/:formName`                           | `formName`                                                                                              |
| `{app}_admin_form_submissions_list`        | `GET /api/admin/forms/:formName/submissions`               | `formName`, `status`, `from`, `to`, `q`, `include_deleted`, `limit`, `cursor`                           |
| `{app}_admin_form_submission_read`         | `GET /api/admin/forms/:formName/submissions/:submissionId` | `formName`, `submissionId`, `reveal`                                                                    |
| `{app}_admin_form_submissions_export`      | `GET /api/admin/forms/:formName/submissions/export`        | `formName`                                                                                              |
| `{app}_admin_form_analytics`               | `GET /api/admin/forms/:formName/analytics`                 | `formName`, `window`: `24h`, `7d` or `30d` (default)                                                    |
| `{app}_admin_users_overview`               | `GET /api/admin/users/overview`                            | `period`: `24h` (default), `7d` or `30d`                                                                |
| `{app}_admin_users_list`                   | `GET /api/admin/users` (JSON)                              | `q`, `role`, `status`, `consoleAccess`, `sort`, `order`, `page`, `limit`                                |
| `{app}_admin_invitations_list`             | `GET /api/admin/invitations`                               | none                                                                                                    |
| `{app}_admin_roles_list`                   | `GET /api/admin/roles`                                     | none                                                                                                    |
| `{app}_admin_groups_list`                  | `GET /api/admin/groups`                                    | none                                                                                                    |
| `{app}_admin_organisation_graph`           | `GET /api/admin/organisation/graph`                        | `node`                                                                                                  |
| `{app}_admin_record_access_read`           | `GET /api/admin/tables/:table/records/:recordId/access`    | `table`, `recordId`                                                                                     |
| `{app}_admin_audit_log_list`               | `GET /api/admin/audit-log`                                 | `actorId`, `action`, `transport`, `resourceType`, `q`, `from`, `to`, `reads`, `limit`, `cursor`         |
| `{app}_admin_audit_log_facets`             | `GET /api/admin/audit-log/facets`                          | none                                                                                                    |
| `{app}_admin_audit_log_entry_read`         | `GET /api/admin/audit-log/:id`                             | `id`                                                                                                    |
| `{app}_admin_report_request_read`          | `GET /api/admin/reports/requests/:requestId`               | `requestId`: answers the bug report address; opening it files nothing                                   |
| `{app}_admin_report_run_read`              | `GET /api/admin/reports/runs/:runId`                       | `runId`                                                                                                 |
| `{app}_admin_report_installation_read`     | `GET /api/admin/reports/installation`                      | none                                                                                                    |
| `{app}_admin_report_latest_read`           | `GET /api/admin/reports/latest`                            | none                                                                                                    |
| `{app}_admin_signature_requests_list`      | `GET /api/admin/signatures`                                | `q`                                                                                                     |

:::details What the admin read tools hold back

- They withhold what their endpoints withhold. Configuration reads never carry a credential, and the environment read says whether a variable is set, never its value.
- A connection read names each token's user, expiry and status, never the token or stored credentials.
- Submission reads leave out the submitted body. `reveal: true` returns it only when `ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED=true` and the caller is an admin, and it writes a critical audit event. Otherwise the read is refused with `body-capture-disabled`.
- The submissions export blanks every field your role may not read.
- The design-system share list gives each share's id and creation time, never its link.
- The OAuth callback and the export of one person's data have no tool. Use the console.
- The `system_automation_runs` tools mask write-only fields and credential headers in trigger data. A `where` on trigger data is refused.
- Run lists are newest first, `limit` runs from 1 to 200 (50 by default), and `nextCursor` is `null` on the last page. A `from` later than `to` is refused.
- An unknown run id and a malformed one get the same not-found error.

:::

Every admin read tool is marked read-only and idempotent; none can retry, approve or change anything. Each call is logged with its argument names and the size of its answer, never the answer. A tool whose endpoint writes an admin audit event writes the same one, marked as coming through MCP (see **Auth, RBAC and Rate Limiting**).
