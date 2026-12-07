# Admin Read API

> The `/api/admin/*` endpoints the operator console is built on: overview and list shapes, the users and tables overviews, the developer reads, the organisation graph and the design-system export. Every one is admin-gated and answering `404` to anyone else.

The operator console reads the `/api/admin/*` endpoints, and you can call them too, for an incident report or a GDPR review. Every one needs an admin session and answers `404` to anyone else.

```bash
# The smallest read: which config is running
curl -H 'Cookie: <admin session>' http://localhost:3000/api/admin/config/version

# A period-scoped overview
curl -H 'Cookie: <admin session>' 'http://localhost:3000/api/admin/tables/overview?period=7d'
```

## Endpoint shapes

| Shape        | Endpoint pattern                   | Body                                                                         |
| ------------ | ---------------------------------- | ---------------------------------------------------------------------------- |
| **Overview** | `GET /api/admin/{domain}/overview` | Period-aware totals, a bucketed time series, and derived health metrics.     |
| **List**     | `GET /api/admin/{domain}`          | Cursor-paginated items, each with an operator-grade `_admin` metadata block. |

Domains include `config`, `automations`, `users`, `tables`, `buckets` and `forms`. Overviews take `?period=24h`, `7d` or `30d`. Lists take a cursor, free-text search and `?include_deleted=true`. A read sets `Cache-Control: no-store` unless it says otherwise.

The tables overview counts up to the moment you read it, so a record written just before the request is included.

## Catalogues

| Endpoint                                                                       | Each item also carries                                                                                                                                           |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/admin/automations`                                                   | `placeholderCount` and `placeholders` while it holds `{{todo.<name>}}` placeholders: each one's `name`, `path` (`actions[1]`), `step` and `label`                |
| `GET /api/admin/automations/runs`                                              | page numbers (`?page=2&limit=25`), the `total` matching, how many failed or wait, and a one-sentence count                                                       |
| `GET /api/admin/connections` and `/:id`                                        | a `label` (its declared label, else `name · provider`), `usedBy` (the automations calling it), `lastUsedAt` and `lastError` (reset to `null` by a later success) |
| `GET /api/admin/templates`                                                     | a `label` from its file name: `templates/reminder-email.html` reads `Reminder email`                                                                             |
| `GET /api/admin/forms`, `/tables/overview` (`by_table`), `/buckets`, `/agents` | its `description`, when declared; a `$t:` description is read in the console's language                                                                          |

## Instance health

`GET /api/admin/attention` carries the **Instance health** card: `version`, `bootedAt`, `database`, `storage` and `aiProvider` (the same values `GET /api/admin/instance` gives), plus `uptimeMs` and a `healthy` or `degraded` verdict per part and overall. Each check has a short timeout, and the AI and S3 checks are cached for a minute.

## The audit trail

`GET /api/admin/audit-log` reads newest first, a page at a time. Follow `nextCursor` (`null` on the last page) and you never repeat or skip an entry.

```bash
curl -H 'Cookie: <admin session>' 'http://localhost:3000/api/admin/audit-log?reads=false&limit=100'
```

- `?limit=` caps a page: 50 by default, 200 at most.
- `?actorId=`, `?action=`, `?transport=` and `?resourceType=` match exactly. `?q=` searches the actor email, action and resource id. `?from=` and `?to=` take a period. Filters combine.
- `?reads=false` hides entries that only record a read (an action ending in `.queried` or `.read`).
- `?format=csv` downloads every matching entry, not a page. Cells starting with `=`, `+`, `-` or `@` are escaped for spreadsheets. The download is itself logged as `audit.export.queried`.
- `GET /api/admin/audit-log/facets` lists actors and actions, most frequent first. `GET /api/admin/audit-log/:id` answers one entry.

Reading the trail writes nothing to it. `reads` other than `true` or `false` answers `400`.

## Form submissions

`GET /api/admin/forms/:form/submissions` adds to each row's `_admin` the `submitter` (absent when anonymous), the `linkedRecord`, the `runCount` and an `answersPreview` (values read `•••` until revealed). One submission's read adds its `_admin.runs`. `GET /api/admin/automations/runs?submissionId=` lists the same runs.

## Accounts

`GET /api/admin/users` gives each account `createdAt`, `lastSignInAt` (`null` if never), `activeSessionCount`, `twoFactorEnabled` and `signInMethods` (`credential` for email and password). It never returns a token, an address or a browser string.

- `?role=member` keeps accounts holding exactly that role.
- `?status=banned` or `?status=active`.
- `?consoleAccess=yes` or `no`, by whether the role opens the console.
- `?format=csv` honours all three.

Your own row carries `self: true` and a `selfLabel` ("You"). A row action can read `self` to hide a Ban or Delete the server would refuse. `GET /api/admin/roles` gives each role a `consoleAccess` flag.

`GET /api/admin/users/:userId/export` exports one person's data: the body of her own `GET /api/account/export`, plus the fields her read rules withhold from her. Write-only values and rows others authored are left out. Each export logs `user.data.exported`.

:::details When an accounts read answers `400` or `404`

- A `status` or `consoleAccess` value outside the listed words answers `400`.
- A role nobody holds answers an empty list.
- The data export answers `404` to the read-only console tier, to anyone else and for an account that does not exist.

:::

## The users overview

`GET /api/admin/users/overview` counts accounts. `totals.roles` lists every role your app can assign, sorted by name, including roles nobody holds (`0`). `totals.without_role` counts accounts whose role is empty or no longer declared; they are granted nothing. The two add up to `totals.users`.

An invitation not yet accepted counts only in `totals.invited`, never in `users`, the role counts or the signups series. The MCP tool `{app}_admin_users_overview` answers the same body.

:::details Upgrading from 0.30.0 or earlier

`totals.by_role` is removed. Read `totals.roles` for per-role counts, `totals.without_role` for accounts no role recognises, and `totals.invited` for pending invitations. Expect `totals.users` to drop by the number of pending invitations.

:::

## Record access

`GET /api/admin/tables/:table/records/:recordId/access` says what each role can do with one record.

- `roles` has one row per declared role, highest first.
- `grants` adds one row per person granted the record, on a table listed in `auth.scopeTables`.
- Each row gives `read`, `update` and `delete` as `yes`, `no` or `depends`, plus `readableFields` and `writableFields`.
- `depends` means the answer turns on who reads, and `condition` says why.

It names roles, fields and people, never a value. Only an administrator reads it; a missing table or record answers `404`. The MCP tool `{app}_admin_record_access_read` answers the same body.

## Developer reads

These feed the console's **Developers** pages. They return facts, never a pre-written string, so your own pages can use them too.

| Endpoint                             | Body                                                                                                                                                                                                                                                                                          |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/admin/instance`            | The public origin, `app.version`, the tables, whether `auth.apiKeys` is on, the `application_type` an OAuth client must send, counts (`tableCount`, `mcpToolCount`, one per MCP category), `bootedAt`, `database`, `storage` and `aiProvider` (`null` if none). `?limit=` caps `tables` only. |
| `GET /api/admin/mcp/tools`           | `{ tools, total }`: the config's whole MCP catalogue, each tool's identifier, category (`table` or `automation`) and description: five tools per table, one per manual automation. `?category=` narrows.                                                                                      |
| `GET /api/admin/config/reflection`   | The redacted running configuration, plus a count per declaration family.                                                                                                                                                                                                                      |
| `GET /api/admin/config/declarations` | Each declaration's identifier and its second level (a table's fields, an automation's trigger). `?family=` narrows to `tables`, `pages`, `forms`, `automations`, `agents`, `buckets` or `connections`.                                                                                        |

An unknown `category` or `family` answers `400`.

## Organisation graph

`GET /api/admin/organisation/graph` feeds the **Access** page: who can reach what, and what looks wrong. It is worked out on every read and stores nothing. The MCP tool `{app}_admin_organisation_graph` answers the same body.

| Key                                   | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nodes`                               | People, agents, roles, teams, everyone (the `open` node), the resources they reach and the automations. Each has an `id`, a `kind`, a `label` and `inFinding`. A label is what readers know a thing by: a page's title without the app's name, a role's or a team's label. A resource also has a `family` and a `familyLabel`, the family in the console's language (`Tables`, `Formulaires`). A page has its address as `detail`. |
| `edges`                               | Membership, grants with their operations, triggers, escalations and automation steps.                                                                                                                                                                                                                                                                                                                                              |
| `findings`                            | Gravest first: a write reachable without signing in, data anyone can read, a person who alone joins two parts of the graph. Each has a `severity` (`critical`, `warning`, `notice`), how many people it exposes (`"unbounded"` for anyone), a sentence and its `nodes`. A read row rule that keeps each caller to her own rows is not reported. An accepted finding moves to `acceptedFindings`.                                   |
| `findingsCount`, `findingsBySeverity` | The totals left to review.                                                                                                                                                                                                                                                                                                                                                                                                         |
| `acceptedFindings`                    | Findings an accepted decision accepts (`decisions[].accepts`), each with `acceptedBy`: the decision's `id` and `title`. Not counted, and they mark no node.                                                                                                                                                                                                                                                                        |
| `exceptions`                          | Per-field restrictions and per-row rules a grant does not show.                                                                                                                                                                                                                                                                                                                                                                    |
| `degraded`                            | Sources that could not be read, so that part is missing. Empty when healthy.                                                                                                                                                                                                                                                                                                                                                       |

`?node=<id>` narrows the graph to one node and what reaches it, echoed as `appliedNode`. Findings and `degraded` are not narrowed. An unknown id answers `200` with an empty graph; a malformed one answers `400`.

## Signing requests

`GET /api/admin/signatures` feeds the **Signatures** page: every signing request, newest first, as `{ requests, query }`. A row names its `id`, `flow`, `table`, `recordId`, `record` (`contracts · 12`), `status`, signers on one line, `sentAt`, and once ended `endedAt` and `keepUntil`. `?q=` searches the flow, record and signer names.

A row never carries a signer's address, phone, link or code. Open one request, its evidence and its export at `/api/signatures/requests/:requestId`, `/evidence` and `/export`. The MCP tool `{app}_admin_signature_requests_list` answers the same body.

:::details Who sees which signing request

A console reader sees exactly the requests whose record she can list in its table; any other request is left out and its page answers `404`. An administrator reads every request's evidence and export, even when the record is gone. Every console tier, read-only included, may call it.

:::

## Design-system export

| Endpoint                              | Format                                                                                           |
| ------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `GET /api/admin/design-system.json`   | A W3C Design Tokens (DTCG 2025.10) document.                                                     |
| `GET /api/admin/design-system.md`     | A markdown brief to paste into an AI agent's context.                                            |
| `GET /api/admin/design-system/tokens` | The resolved tokens by group. `?group=code` gives one row per role `design.code.tokens` colours. |

They read `design` only, never an environment variable or record data, so the output is safe to share. `sovrium design-system` gives the same content offline.

## Related reading

- **Admin Dashboard**: the console these endpoints serve, its access model and every page it renders.
- **Activity Monitoring**: the audit-log stream every admin call writes to.
- **Security Hardening**: RBAC, 404-not-403, rate limiting.
