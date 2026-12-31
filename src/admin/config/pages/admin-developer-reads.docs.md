# Developer Reads API

> Admin reads of the running instance: its facts, its MCP tool catalogue, the redacted configuration it booted from, its declarations, and the design-system export.

Use when the person asks: "check the deploy picked up my new table", "is a security alert open on this server", "which tools can an AI call on my app", "show the running config without the passwords", "export our colours for the designer".

## Operation

No operation ships for this yet: these are reads over HTTP with an admin session. They feed the console's **Developers** pages and return facts, never a pre-written string, so your own pages can use them too.

```bash
curl -H 'Cookie: <admin session>' 'http://localhost:3000/api/admin/config/declarations?family=tables'
```

## Constraints on the instance reads

- Admin-only; anyone else gets `404`.
- `GET /api/admin/instance`: the public origin, `app.version`, the tables, whether `auth.apiKeys` is on, the `application_type` an OAuth client must send, counts (`tableCount`, `mcpToolCount`, one per MCP category), `bootedAt`, `database`, `storage` and `aiProvider` (`null` if none). `?limit=` caps `tables` only.
- It also gives `engineVersion`, the Sovrium release that runs, and what the last release check found, under the names below.
- `GET /api/admin/mcp/tools` answers `{ tools, total }`: the config's whole MCP catalogue, each tool's identifier, category (`table` or `automation`) and description. Five tools per table, one per manual automation. `?category=` narrows.
- `GET /api/admin/config/schema`: the configuration this instance booted from, every credential redacted, as a tree. It has no write method.
- `GET /api/admin/config/reflection`: the redacted running configuration, plus a count per declaration family.
- `GET /api/admin/config/declarations`: each declaration's identifier and its second level (a table's fields, an automation's trigger). `?family=` narrows to `tables`, `pages`, `forms`, `automations`, `agents`, `buckets` or `connections`.
- An unknown `category` or `family` answers `400`.

## Constraints on the release fields

- `releaseStatus`: `up-to-date`, `update-available`, `security-update` or `unknown` (the check failed), with its time in `releaseCheckedAt`. Both are absent when checks are off, before the first one ends, or for a key naming one organisation.
- `releaseCheckFailedAt`: the last check failed at this time, and the other fields come from the earlier one at `releaseCheckedAt`. Absent otherwise.
- `latestVersion`: absent under `unknown`.
- `securityAdvisories`: the published advisories covering this version. `[]` means none does; absent means they could not be read.
- Reading them never starts a check.

## Constraints on the design-system export

- `GET /api/admin/design-system.json`: a W3C Design Tokens (DTCG 2025.10) document.
- `GET /api/admin/design-system.md`: a markdown brief to paste into an AI agent's context.
- `GET /api/admin/design-system/tokens`: the resolved tokens by group. `?group=code` gives one row per role `design.code.tokens` colours.
- They read `design` only, never an environment variable or record data, so the output is safe to share. `sovrium design-system` gives the same content offline. The whole bundle: **The Portable Bundle**.

## Prove it live

After adding a `clients` table and restarting, the declarations read above lists `clients` with its fields, and `GET /api/admin/mcp/tools?category=table` counts five more tools.
