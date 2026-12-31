# MCP Admin Reads: Releases and Configuration

> The admin read tools over the app's releases, decisions, configuration, templates and overall health, each with the admin endpoint it mirrors and its arguments.

Use when the person asks: "ask Claude what changed in the last release", "which environment variables are set?", "what needs my attention?", "which AI clients are connected?".

## Operation

No operation ships for this yet: an admin's AI client calls the tools below once the operator sets `MCP_ENABLED=true`.

## Config

```json
{ "name": "crm_admin_release_read", "arguments": { "hash": "b3f1c9e2" } }
```

## Constraints on release and configuration tools

- `{app}_admin_releases_list`: `GET /api/admin/releases`; no argument.
- `{app}_admin_release_read`: `GET /api/admin/releases/:hash`; `hash`, a config hash or a boot id.
- `{app}_admin_decisions_list`: `GET /api/admin/decisions`; no argument.
- `{app}_admin_glossary_list`: `GET /api/admin/glossary`; no argument.
- `{app}_admin_config_schema`: `GET /api/admin/config/schema`; no argument.
- `{app}_admin_env_list`: `GET /api/admin/env`; no argument. It says whether a variable is set, never its value.
- `{app}_admin_config_version`: `GET /api/admin/config/version`; no argument.
- `{app}_admin_config_reflection`: `GET /api/admin/config/reflection`; no argument.
- `{app}_admin_config_declarations_list`: `GET /api/admin/config/declarations`; `family`.
- `{app}_admin_templates_list`: `GET /api/admin/templates`; no argument.
- `{app}_admin_template_preview_read`: `GET /api/admin/templates/preview`; `path`, the asset path as declared.

## Constraints on instance and health tools

- `{app}_admin_instance_read`: `GET /api/admin/instance`; `limit`.
- `{app}_admin_mcp_tools_list`: `GET /api/admin/mcp/tools`; `category`: `table`, `automation` or `admin`.
- `{app}_admin_mcp_clients_list`: `GET /api/admin/mcp/clients`; no argument.
- `{app}_admin_overview_read`: `GET /api/admin/overview`; no argument.
- `{app}_admin_attention_read`: `GET /api/admin/attention`; no argument.
- `{app}_admin_search`: `GET /api/admin/search`; `q`.
- `{app}_admin_footprint_overview`: `GET /api/admin/footprint/overview`; no argument.
- `{app}_admin_storage_status`: `GET /api/admin/storage/status`; no argument.
- `{app}_admin_tables_overview`: `GET /api/admin/tables/overview`; `period`: `24h` (default), `7d` or `30d`.
- Admin-tier credentials only; read-only, and never a credential in the answer.

## Prove it live

Call `{app}_admin_env_list` as an admin: every declared variable is listed as set or unset, and no value appears.
