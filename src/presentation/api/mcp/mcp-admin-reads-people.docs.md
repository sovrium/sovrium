# MCP Admin Reads: People, Audit and Reports

> The admin read tools over users, invitations, roles and groups, who may open a record, the audit log, bug reports and signature requests, each with the admin endpoint it mirrors.

Use when the person asks: "ask Claude who signed up this week", "who can open this client's record?", "what did Paul change yesterday?", "which contracts are still waiting for a signature?".

## Operation

No operation ships for this yet: an admin's AI client calls the tools below once the operator sets `MCP_ENABLED=true`.

## Config

```json
{ "name": "crm_admin_record_access_read", "arguments": { "table": "clients", "recordId": "42" } }
```

## Constraints on people and access

- `{app}_admin_users_overview`: `GET /api/admin/users/overview`; `period`: `24h` (default), `7d` or `30d`.
- `{app}_admin_users_list`: `GET /api/admin/users` (JSON); `q`, `role`, `status`, `consoleAccess`, `sort`, `order`, `page`, `limit`.
- `{app}_admin_invitations_list`: `GET /api/admin/invitations`; no argument.
- `{app}_admin_roles_list`: `GET /api/admin/roles`; no argument.
- `{app}_admin_groups_list`: `GET /api/admin/groups`; no argument.
- `{app}_admin_organisation_graph`: `GET /api/admin/organisation/graph`; `node`.
- `{app}_admin_customer_organizations_list`: `GET /api/admin/organizations`; `status`, `search`, `sort`, `order`, `limit`, `offset`, `page`. Offered only by an app declaring `auth.organizations`.
- `{app}_admin_customer_organizations_get`: `GET /api/admin/organizations/{id}`; `id`. Offered by the same apps.
- `{app}_admin_record_access_read`: `GET /api/admin/tables/:table/records/:recordId/access`; `table`, `recordId`.

## Constraints on the audit log, reports and signatures

- `{app}_admin_audit_log_list`: `GET /api/admin/audit-log`; `actorId`, `action`, `transport`, `resourceType`, `q`, `from`, `to`, `reads` (`false` leaves out the reads), `format` (`csv`), `limit`, `cursor`.
- `{app}_admin_audit_log_facets`: `GET /api/admin/audit-log/facets`; no argument.
- `{app}_admin_audit_log_entry_read`: `GET /api/admin/audit-log/:id`; `id`.
- `{app}_admin_report_request_read`: `GET /api/admin/reports/requests/:requestId`; `requestId`. Answers the bug report address; opening it files nothing.
- `{app}_admin_report_run_read`: `GET /api/admin/reports/runs/:runId`; `runId`.
- `{app}_admin_report_installation_read`: `GET /api/admin/reports/installation`; no argument.
- `{app}_admin_report_latest_read`: `GET /api/admin/reports/latest`; no argument.
- `{app}_admin_signature_requests_list`: `GET /api/admin/signatures`; `q`.
- The export of one person's data has no tool. Use the console.

## Prove it live

Call `{app}_admin_audit_log_list` with `transport: "mcp"` after a run-history read: the entry that read wrote is listed, marked as made through MCP.
