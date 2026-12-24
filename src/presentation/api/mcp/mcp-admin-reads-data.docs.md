# MCP Admin Reads: Links, Files, Agents and Forms

> The admin read tools over short links, connections, buckets, agents and their conversations, and forms with their submissions, each with the admin endpoint it mirrors.

Use when the person asks: "ask Claude how many people filled in the contact form", "show my assistant the latest submissions", "what did the support agent say to customers?", "which files are in the uploads bucket?".

## Operation

No operation ships for this yet: an admin's AI client calls the tools below once the operator sets `MCP_ENABLED=true`.

## Config

```json
{
  "name": "crm_admin_form_submissions_list",
  "arguments": { "formName": "contact", "status": "new", "limit": 20 }
}
```

## Constraints on links, connections, buckets and agents

- `{app}_admin_links_list`: `GET /api/admin/links`; `q`, `tag`, `source`, `state`, `include_archived`, `limit`, `cursor`.
- `{app}_admin_link_read`: `GET /api/admin/links/:slug`; `slug`.
- `{app}_admin_connections_list`: `GET /api/admin/connections`; no argument. `{app}_admin_connection_read`: `GET /api/admin/connections/:id`; `id`. Each token's user, expiry and status, never the token or stored credentials.
- `{app}_admin_buckets_list`: `GET /api/admin/buckets`; `provider`, `limit`, `cursor`.
- `{app}_admin_bucket_read`: `GET /api/admin/buckets/:bucketName`; `bucketName`.
- `{app}_admin_buckets_overview`: `GET /api/admin/buckets/overview`; `period`: `24h` (default), `7d` or `30d`.
- `{app}_admin_bucket_files_list`: `GET /api/admin/buckets/:bucketName/files`; `bucketName`, `sort`, `order`, `type`, `q`, `limit`, `cursor`.
- `{app}_admin_agents_list`: `GET /api/admin/agents`; `limit`, `cursor`. `{app}_admin_agent_read`: `GET /api/admin/agents/:name`; `name`.
- `{app}_admin_agent_conversations_list`: `GET /api/admin/agents/:name/conversations`; `name`, `from`, `to`, `q`, `userId`, `period`, `format`, `limit`, `cursor`.
- `{app}_admin_agent_conversation_read`: `GET /api/admin/agents/:name/conversations/:id`; `name`, `id`. Writes one audit entry per conversation.

## Constraints on forms

- `{app}_admin_forms_list`: `GET /api/admin/forms`; `search`, `limit`, `cursor`.
- `{app}_admin_form_read`: `GET /api/admin/forms/:formName`; `formName`.
- `{app}_admin_form_submissions_list`: `GET /api/admin/forms/:formName/submissions`; `formName`, `status`, `from`, `to`, `q`, `include_deleted`, `limit`, `cursor`.
- `{app}_admin_form_submission_read`: `GET /api/admin/forms/:formName/submissions/:submissionId`; `formName`, `submissionId`, `reveal`.
- Submission reads leave out the submitted body. `reveal: true` returns it only when `ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED=true` and the caller is an admin, and writes a critical audit event. Otherwise it is refused with `body-capture-disabled`.
- `{app}_admin_form_submissions_export`: `GET /api/admin/forms/:formName/submissions/export`; `formName`. It blanks every field your role may not read.
- `{app}_admin_form_analytics`: `GET /api/admin/forms/:formName/analytics`; `formName`, `window`: `24h`, `7d` or `30d` (default).

## Prove it live

Call `{app}_admin_form_submission_read` with `reveal: true` while `ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED` is unset: it is refused with `body-capture-disabled`.
