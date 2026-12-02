# Console Pages

> Every page the operator console serves, in sidebar order, and the declaration that makes each one appear.

A console page appears only when your config declares what it shows. Otherwise it answers `404` and leaves the sidebar.

```yaml
auth:
  strategies:
    - type: emailAndPassword
  apiKeys: true # adds API keys under Developers
tables:
  - id: 1
    name: tickets # adds Records, opening on tickets
    fields:
      - { id: 1, name: title, type: single-line-text }
automations: [] # the same as no automations: no Runs page
```

A group left empty draws no heading. An empty list counts as undeclared.

| Route                          | What it is                                                                                                                                                                                                                                           | Shown when                                                    |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `/_admin`                      | Overview: what needs you, the assistant, instance health and the activity trend.                                                                                                                                                                     | always                                                        |
| `/_admin/runs`                 | Run history, newest first, refreshing every few seconds. Search and filter by automation and status; **Filters** holds trigger, period and **Show routine runs**. A second tab pauses an automation and marks **Needs setup** with its placeholders. | `automations`                                                 |
| `/_admin/runs/:id`             | One run: status, timing, what started it, the error and a Retry when it failed, each step with its log and data, and links to the record it touched.                                                                                                 | `automations`                                                 |
| `/_admin/submissions`          | The forms, with submission counts and completion rates.                                                                                                                                                                                              | `forms`                                                       |
| `/_admin/submissions/:form`    | One form's inbox: who sent each submission and its first answers, masked until **Reveal answers**; **Download a copy**; analytics on a second tab.                                                                                                   | `forms`                                                       |
| `/_admin/conversations`        | The app's agents; opens on the first.                                                                                                                                                                                                                | `agents`                                                      |
| `/_admin/conversations/system` | The built-in assistant's conversation history.                                                                                                                                                                                                       | `agents`                                                      |
| `/_admin/conversations/:agent` | One agent's conversations, the tools each answer ran, narrowed by person or period, exported as CSV.                                                                                                                                                 | `agents`                                                      |
| `/_admin/records`              | Records; opens on the first table.                                                                                                                                                                                                                   | `tables`                                                      |
| `/_admin/records/:table`       | One table: find, sort, filter, open a row in a drawer (Access and, for an administrator, Permissions tabs), **Add a record**, **Import a file**, **Download a copy**.                                                                                | `tables`                                                      |
| `/_admin/records/:table/:id`   | One record on its own page, read-only, as the records API returns it to you. **More** opens it in the drawer.                                                                                                                                        | `tables`                                                      |
| `/_admin/files`                | Storage buckets, with usage over the period.                                                                                                                                                                                                         | `buckets`                                                     |
| `/_admin/files/system`         | The built-in bucket: every file a record attaches.                                                                                                                                                                                                   | `buckets`                                                     |
| `/_admin/files/:bucket`        | One bucket's files as a list or a grid, with **Upload files**. A refused file is named in a message.                                                                                                                                                 | `buckets`                                                     |
| `/_admin/signatures`           | Every signing request: flow, record, status, each signer's state, and how long its evidence is kept. `/_admin/signatures/:id` shows the fingerprint, the evidence log and **Download the evidence** for `sovrium signature verify`. Read-only.       | `signatures`                                                  |
| `/_admin/users`                | Every account with its last activity and status (Active, Banned, Not yet claimed), filtered by role and status, **Download a copy**, an **Actions** menu per row, and invitations on a second tab.                                                   | always                                                        |
| `/_admin/users/:id`            | One account: role, groups, sessions, two-factor, sign-in methods; for an administrator, its grants, **Export data**, ban and delete (never on your own account).                                                                                     | always                                                        |
| `/_admin/organisation`         | Access: who reaches what, with findings listed and marked on the Map. A finding an accepted decision accepts (`decisions[].accepts`) is listed apart, links to that decision, and is not counted.                                                    | `auth` and at least one of `tables`, `forms`, `buckets`       |
| `/_admin/analytics`            | Views, visitors, sessions, sources and the event log. With analytics off, a card names the key to add.                                                                                                                                               | always; figures need `analytics` and an admin-equivalent role |
| `/_admin/links`                | Every short link, and which ones you may change.                                                                                                                                                                                                     | `links`                                                       |
| `/_admin/links/:slug`          | One link's traffic by target, and mint, re-point and kill.                                                                                                                                                                                           | `links`                                                       |
| `/_admin/templates`            | The template assets: kind, sample data, and the steps that read them.                                                                                                                                                                                | a template in `assets`                                        |
| `/_admin/templates/:path*`     | One template with its sample data, or its `sovrium render` command.                                                                                                                                                                                  | a template in `assets`                                        |
| `/_admin/api`                  | The OpenAPI reference.                                                                                                                                                                                                                               | always                                                        |
| `/_admin/mcp`                  | How to connect an AI client over MCP.                                                                                                                                                                                                                | always                                                        |
| `/_admin/api-keys`             | Your own API keys: mint, copy once, revoke.                                                                                                                                                                                                          | `auth.apiKeys: true`                                          |
| `/_admin/connections`          | Outbound credentials: status, which automations use each, last use and error, token expiry. A failed run's **Open connections** lands here, narrowed.                                                                                                | `connections`                                                 |
| `/_admin/env`                  | Which declared environment variables resolved. An unset required one is named in an alert. A blank `default: ''` counts as no default.                                                                                                               | always                                                        |
| `/_admin/report`               | A bug report prefilled with this installation's facts and the last internal error's request ID.                                                                                                                                                      | always                                                        |
| `/_admin/audit-log`            | Who read or changed what, newest first, filtered by actor, action, door, resource, period or search. **Export CSV** or **Export selected**. Reads stay hidden until **Show reads**.                                                                  | always                                                        |
| `/_admin/changelog`            | What this instance has booted, release by release.                                                                                                                                                                                                   | always                                                        |
| `/_admin/changelog/:hash`      | What changed between two boots.                                                                                                                                                                                                                      | always                                                        |
| `/_admin/decisions`            | The decision register this config declares.                                                                                                                                                                                                          | `decisions`                                                   |
| `/_admin/decisions/:id`        | One decision.                                                                                                                                                                                                                                        | `decisions`                                                   |
| `/_admin/footprint`            | What serving this instance consumed: response grades, cache, memory, CPU, the largest stored resources, the eco settings.                                                                                                                            | always                                                        |
| `/_admin/design-system`        | The design-system section: see **Design System Console**.                                                                                                                                                                                            | always                                                        |
| `/_admin/profile`              | Your account and the operator emails you receive.                                                                                                                                                                                                    | always                                                        |
| `/_admin/gdpr`                 | Your own data export and account erasure.                                                                                                                                                                                                            | always                                                        |
| `/_admin/login`                | The sign-in card, and its code step at `/_admin/two-factor`.                                                                                                                                                                                         | always                                                        |
| `/_admin/forgot-password`      | Request a recovery mail. Without outgoing mail, it says who can reset the password.                                                                                                                                                                  | always                                                        |
| `/_admin/reset-password`       | Set a new password from a recovery link.                                                                                                                                                                                                             | always                                                        |
| `/_admin/accept-invitation`    | An invited operator sets a password and joins.                                                                                                                                                                                                       | always                                                        |
| `/_admin/404`                  | Shown to a signed-in operator on an address no page answers.                                                                                                                                                                                         | always                                                        |
| `/_admin/500`                  | Shown when a console page fails to draw: the request ID, Reload and the report.                                                                                                                                                                      | always                                                        |

:::details Why a page or a row is missing

- `/_admin/api-keys` answers `404` while `auth.apiKeys` is off.
- The submissions inbox lists only answers sent through the form. Rows imported or seeded into the form's table are records of that table.
- A record page for a record or table that does not exist answers the console's Page not found.
- On a record page, a value copied or counted from a record you may not read is left out, and a write-only field reads set or not set.

:::

## Addresses that moved

Old addresses answer a permanent redirect to the new one, query string kept, so bookmarks still land.

| Old address (under the console)      | Now                                         |
| ------------------------------------ | ------------------------------------------- |
| /tables, /tables/{table}             | /records, /records/{table}                  |
| /tables/{table}/access/{record}      | /records/{table}?record={record}&tab=access |
| /forms, /forms/{form}                | /submissions, /submissions/{form}           |
| /buckets, /buckets/{bucket}          | /files, /files/{bucket}                     |
| /agents, /agents/{agent}             | /conversations, /conversations/{agent}      |
| /automations, /automations/runs/{id} | /runs, /runs/{id}                           |
| /pages                               | /analytics                                  |
| /users/invitations                   | /users?tab=invitations                      |

![The Records surface: a tickets table with sortable columns, status badges, and a records toolbar](/docs/screenshots/admin/records.avif)

![The Runs surface: automation-run history with status badges, duration, and per-automation filters](/docs/screenshots/admin/automation-runs.avif)

![The Users surface: the account directory with role, status, and per-user actions](/docs/screenshots/admin/users.avif)

## Related reading

- **Admin Dashboard**: who can open the console, signing in, the overview and the profile.
- **Admin Read API**: the endpoints behind each page.
