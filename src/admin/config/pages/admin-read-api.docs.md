# Admin Read API

> The admin-only `/api/admin/*` endpoints behind the operator console: the overview and list shapes, their parameters, the catalogues and instance health. Anyone else gets `404`.

Use when the person asks: "get the app's figures from a script", "which version is running on the server", "list the automations with missing setup", "is the database healthy".

## Operation

No operation ships for this yet: these are reads over HTTP with an admin session, never config.

```bash
curl -H 'Cookie: <admin session>' http://localhost:3000/api/admin/config/version
curl -H 'Cookie: <admin session>' 'http://localhost:3000/api/admin/tables/overview?period=7d'
```

## Constraints

- Every endpoint needs an admin session and answers `404` to anyone else. Who that is: **Who Opens the Console**.
- **Overview** shape, `GET /api/admin/{domain}/overview`: period-aware totals, a bucketed time series, and derived health metrics. Overviews take `?period=24h`, `7d` or `30d`.
- **List** shape: `buckets`, `forms`, a form's `submissions`, `links` and `automations/runs` page with `?limit=` and `?cursor=` (the `nextCursor` of the previous answer), and each of their items carries an operator-grade `_admin` metadata block.
- Free-text search is `?q=` on `users`, `links`, `signatures`, `audit-log`, `automations/runs`, a form's submissions, a bucket's files and an agent's conversations, and `?search=` on `forms`. `buckets` has none.
- `?include_deleted=true` adds deleted rows to one list, a form's submissions. Leave the flag out to hide them: `?include_deleted=false` shows them too. `buckets`, `forms` and `automations/runs` accept the flag and answer the same list.
- Domains include `config`, `automations`, `users`, `tables`, `buckets` and `forms`.
- A read sets `Cache-Control: no-store` unless it says otherwise.
- Limits, each answered `400` naming it when exceeded: a free-text search 200 characters, an id or a name a list matches exactly 256, a cursor 1,024, a bucket's `type` 255.
- The tables overview counts up to the moment you read it, so a record written just before the request is included.

## Constraints on catalogues

- `GET /api/admin/automations`: while an automation holds `{{todo.<name>}}` placeholders, `placeholderCount` and `placeholders`, each with its `name`, `path` (`actions[1]`), `step` and `label`.
- `GET /api/admin/automations/runs`: page numbers (`?page=2&limit=25`), the `total` matching, how many failed or wait, and a one-sentence count.
- `GET /api/admin/connections` and `/:id`: a `label` (its declared label, else `name · provider`), `usedBy` (the automations calling it), `lastUsedAt` and `lastError` (reset to `null` by a later success).
- `GET /api/admin/templates`: a `label` from its file name: `templates/reminder-email.html` reads `Reminder email`.
- `GET /api/admin/forms`, `/tables/overview` (`by_table`), `/buckets`, `/agents`: its `description` when declared; a `$t:` description is read in the console's language.

## Constraints on instance health

- `GET /api/admin/attention` carries the **Instance health** card: `version`, `bootedAt`, `database`, `storage` and `aiProvider` (the values `GET /api/admin/instance` gives), plus `uptimeMs` and a `healthy` or `degraded` verdict per part and overall.
- Each check has a short timeout; the AI and S3 checks are cached for a minute.

## Prove it live

`curl -H 'Cookie: <admin session>' http://localhost:3000/api/admin/config/version` answers the running version; the same call without the cookie answers `404`.
