# MCP Admin Reads: Design System and Schema

> The admin read tools over the app's design system, its component types and its field types, each with the admin endpoint it mirrors and its arguments.

Use when the person asks: "have Claude read my brand colours", "export my design tokens to my assistant", "which components can a page use?", "what field types exist?".

## Operation

No operation ships for this yet: an admin's AI client calls the tools below once the operator sets `MCP_ENABLED=true`.

## Config

```json
{ "name": "crm_admin_design_system_json", "arguments": { "flat": true, "mode": "dark" } }
```

## Constraints on the design-system tools

- `{app}_admin_design_system_json`: `GET /api/admin/design-system.json`; `flat`: `true` for the tokens as rows; `mode`: `light` (default) or `dark`.
- `{app}_admin_design_system_markdown`: `GET /api/admin/design-system.md`; no argument, answers the markdown text.
- `{app}_admin_design_system_css`: `GET /api/admin/design-system.css`; no argument, answers the theme stylesheet text.
- `{app}_admin_design_system_tokens`: `GET /api/admin/design-system/tokens`; `group`.
- `{app}_admin_design_system_guidance`: `GET /api/admin/design-system/guidance`; `kind`, `label`.
- `{app}_admin_design_system_coverage`: `GET /api/admin/design-system/coverage`; `key`.
- `{app}_admin_design_system_usage`: `GET /api/admin/design-system/usage`; `subject`, `name`.
- `{app}_admin_design_system_exports`, `_brand`, `_zones`, `_type_ladder`: `GET /api/admin/design-system/exports`, `/brand`, `/zones`, `/type-ladder`; no argument.

## Constraints on specimens, shares, bundle and schema

- `{app}_admin_design_system_specimen_rows`: `GET /api/admin/design-system/specimen-rows`; `rows` (`0` for the empty state), `page`, `limit`.
- `{app}_admin_design_system_specimen_graph`: `GET /api/admin/design-system/specimen-graph`; no argument.
- `{app}_admin_design_system_shares_list`: `GET /api/admin/design-system/shares`; no argument. Each share's id and creation time, never its link.
- `{app}_admin_design_system_bundle`: `GET /api/admin/design-system/bundle`; `pages`: `true` adds the app's pages. Answers the bundle manifest. The zip itself has no tool.
- `{app}_admin_design_system_bundle_file`: `GET /api/admin/design-system/bundle/file`; `path`, one text file the manifest lists. Not audited; the manifest read is.
- `{app}_admin_component_types_list`: `GET /api/admin/schema/component-types`; no argument.
- `{app}_admin_component_type_read`: `GET /api/admin/schema/component-types/:type`; `type`, `routesLimit`.
- `{app}_admin_component_type_options`: `GET /api/admin/schema/component-types/:type/options`; `type`, `group`.
- `{app}_admin_field_types_list`: `GET /api/admin/schema/field-types`; no argument.

## Prove it live

Call `{app}_admin_design_system_markdown` as an admin: it answers the same text as `GET /api/admin/design-system.md` in the browser.
