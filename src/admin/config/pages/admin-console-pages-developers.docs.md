# Console Pages for Developers

> The console pages for API keys, outbound connections, environment variables, the audit log, the changelog, decisions, the footprint and the bug report.

Use when the person asks: "create an API key", "which environment variables are missing", "who changed this record", "why is my Gmail connection failing".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  apiKeys: true # adds API keys under Developers
```

## Constraints on configured pages

- `/_admin/api-keys` (with `auth.apiKeys: true`): your own API keys, mint, copy once, revoke. It answers `404` while `auth.apiKeys` is off.
- `/_admin/connections` (with `connections`): outbound credentials with status, which automations use each, last use and error, token expiry. A failed run's **Open connections** lands here, narrowed.
- `/_admin/decisions` and `/_admin/decisions/:id` (with `decisions`): the decision register this config declares, and one decision.
- `/_admin/glossary`: the words and rules this config’s glossary declares, each with what it means and what it stands for. Read-only.

## Constraints on pages always shown

- `/_admin/api`: the OpenAPI reference. `/_admin/mcp`: how to connect an AI client over MCP.
- `/_admin/env`: which declared environment variables resolved. An unset required one is named in an alert. A blank `default: ''` counts as no default.
- `/_admin/report`: a bug report prefilled with this installation's facts and the last internal error's request ID.
- `/_admin/audit-log`: who read or changed what, newest first, filtered by actor, action, door, resource, period or search. **Export CSV** or **Export selected**. Reads stay hidden until **Show reads**.
- `/_admin/changelog`: what this instance has booted, release by release. `/_admin/changelog/:hash`: what changed between two boots.
- `/_admin/footprint`: what serving this instance consumed: response grades, cache, memory, CPU, the largest stored resources, the eco settings.
- `/_admin/design-system`: the design-system section, see **Design System Console**.

## Prove it live

```bash
curl -s -o /dev/null -w '%{http_code}\n' -H 'Cookie: <admin session>' http://localhost:3000/_admin/api-keys
```

It prints `200` with `apiKeys: true`, and `404` once the key is removed.
