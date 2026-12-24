# Console Pages

> Every console page under `/_admin`, one line each, and what makes a page appear.

Use when the person asks: "what pages does the admin have", "why is there no Runs page in my console", "which address shows the form answers", "where is the audit log".

## Operation

No operation ships for this yet: edit the config below. A page appears once the config declares what it shows.

## Config

```yaml
tables:
  - id: 1
    name: tickets # adds Records, opening on tickets
    fields:
      - { id: 1, name: title, type: single-line-text }
```

## Pages for data and content

| Route                          | What it is                  |
| ------------------------------ | --------------------------- |
| `/_admin`                      | Overview and what needs you |
| `/_admin/records`              | Records, on the first table |
| `/_admin/records/:table`       | One table's records         |
| `/_admin/records/:table/:id`   | One record, read-only       |
| `/_admin/runs`                 | Automation run history      |
| `/_admin/runs/:id`             | One run, step by step       |
| `/_admin/submissions`          | Forms and completion rates  |
| `/_admin/submissions/:form`    | One form's submissions      |
| `/_admin/conversations`        | Agents, on the first one    |
| `/_admin/conversations/system` | The assistant's history     |
| `/_admin/conversations/:agent` | One agent's conversations   |
| `/_admin/files`                | Storage buckets and usage   |
| `/_admin/files/system`         | Files records attach        |
| `/_admin/files/:bucket`        | One bucket, with upload     |
| `/_admin/signatures`           | Signing requests            |
| `/_admin/analytics`            | Views, visitors and events  |
| `/_admin/links`                | Short links                 |
| `/_admin/links/:slug`          | One link's traffic          |
| `/_admin/templates`            | Template assets             |
| `/_admin/templates/:path*`     | One template, sample data   |
| `/_admin/design-system`        | The design system section   |

## Pages for people, developers and the instance

| Route                       | What it is                 |
| --------------------------- | -------------------------- |
| `/_admin/users`             | Accounts and invitations   |
| `/_admin/users/:id`         | One account                |
| `/_admin/organisation`      | Who reaches what           |
| `/_admin/api`               | The OpenAPI reference      |
| `/_admin/mcp`               | Connecting an AI over MCP  |
| `/_admin/api-keys`          | Your own API keys          |
| `/_admin/connections`       | Outbound credentials       |
| `/_admin/env`               | Declared variables         |
| `/_admin/report`            | A prefilled bug report     |
| `/_admin/audit-log`         | Who read or changed what   |
| `/_admin/changelog`         | Boots, release by release  |
| `/_admin/changelog/:hash`   | Changes between two boots  |
| `/_admin/decisions`         | The decision register      |
| `/_admin/decisions/:id`     | One decision               |
| `/_admin/glossary`          | Declared words and rules   |
| `/_admin/footprint`         | What serving consumed      |
| `/_admin/profile`           | Your account and emails    |
| `/_admin/gdpr`              | Your data export, erasure  |
| `/_admin/login`             | The sign-in card           |
| `/_admin/two-factor`        | The sign-in code step      |
| `/_admin/forgot-password`   | Request a recovery mail    |
| `/_admin/reset-password`    | Set a new password         |
| `/_admin/accept-invitation` | An invited operator joins  |
| `/_admin/404`               | An address nothing answers |
| `/_admin/500`               | A page that failed to draw |

## Constraints

- A page whose declaration is missing answers `404` and leaves the sidebar; an empty list counts as undeclared.
- Detail: **Console Pages for Records, Runs and Submissions**, **for Content**, **for People and Access**, **for Developers**.

## Prove it live

```bash
sovrium docs admin records
```

It prints the `/_admin/records` rows above.
