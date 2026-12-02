# Security Model

> Who can reach your data and through which door: the database stays private, every read and write passes the engine checks, and an owner-only row rule is one line of config.

No browser, script or AI ever connects to your database. Everything goes through the engine, which checks the same rules on every door. A rule that each person sees only their own rows looks like this:

```yaml
tables:
  - name: journal_entries
    fields:
      - { id: 1, name: title, type: single-line-text, required: true }
      - { id: 2, name: created_by, type: created-by }
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: authenticated
    rowLevelPermissions:
      read: { when: { field: created_by, operator: eq, value: $currentUser.id } }
      write: { when: { field: created_by, operator: eq, value: $currentUser.id } }
      delete: { when: { field: created_by, operator: eq, value: $currentUser.id } }
```

Sovrium stamps the `created-by` field on every create and never takes it from the request. Headers, CSRF and secrets are covered in **Security Hardening**.

## Who can reach what

| Who                                                        | What they hold                                                                          | What they reach                                                                                               |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| A visitor who is not signed in                             | Nothing                                                                                 | The pages, forms and records your config opens to `all`, and no row a rule naming the signed-in person scopes |
| A signed-in person                                         | A session cookie                                                                        | What her role, her groups and her assignments grant, narrowed by each table's row and field rules             |
| A script or service                                        | An API key, valid one year unless minted for less                                       | What the person who minted the key may reach, resolved again on every request, except account management      |
| An AI client                                               | An API key, or an OAuth access token a person authorised, presented to the MCP endpoint | The same as that person; an MCP tool is one more door, not a wider one                                        |
| A person holding the `admin` role (or the top custom role) | A session                                                                               | Every row of every table, past row-level rules, and the operator console at `/_admin`                         |
| The operator                                               | `DATABASE_URL` or the data directory, the encryption key, the server and its backups    | Everything, directly. This is the one principal no rule constrains                                            |

An API key never reaches account management (`/api/auth/admin/*`), the organisation or its groups, notification preferences or account deletion. Those answer a key `404`.

No route accepts SQL or forwards a query as written, and no configuration changes over HTTP. The browser receives HTML and JSON already filtered for the person asking.

## What a read checks

Every read, on every door, runs four checks:

1. **The table's role gate.** `permissions.read` must admit the caller's role, groups or assignments. Otherwise the table answers as if it did not exist.
2. **The row rule.** `rowLevelPermissions.read.when` becomes part of the query, so an excluded row is never fetched.
3. **The trash.** Soft-deleted rows stay out unless the caller asks for the trash and may see it.
4. **The fields.** Only fields the caller may read are returned, filtered, grouped or counted, so a hidden field cannot leak through a filter.

A row outside these checks answers `404`, like a row that does not exist.

## What a write checks

A create, update or delete runs the same role gate for its operation, then:

- **Create**: the new row, defaults included, must satisfy `rowLevelPermissions.create.when`.
- **Update**: the row must pass the `read` and `write` rules before the change, and the `write` rule after it, so nobody can hand a record to a scope that is not theirs.
- **Delete and restore**: the row must pass the `read` and `delete` rules. A restore is judged on the row in the trash.
- **Every write**: fields the caller may not write are refused, values are validated, rich text is cleaned, and authorship fields are stamped by the engine.

A refused write answers `404` and changes nothing. A table that requires a session answers a visitor `401`.

:::details When two writes meet one record

A table's `rules` are judged on the record as it stands when the write lands. An update whose record changed in between is refused with `409`, and nothing is written. Upserts and restores are judged the same way, and a batch restore or upsert that one rule refuses writes no row at all.

:::

## The same rule on every door

A rule applies wherever the data can be reached: the records API with its batches, exports and figures; pages and their lists, boards, calendars and record pages; hosted forms and their relationship choices; real-time subscriptions; search and the command palette; MCP tools; the AI chat; and an automation a person starts by hand, which writes as that person.

An automation nobody started (a schedule, a webhook, a record event, a form submission) acts for the app and is not narrowed by any reader's rules. It does what your config says.

## One instance, one app, one database

An instance serves one app, as one organisation, from one database, with no tenancy inside it. To keep two customers' data apart, run one instance and one database for each. Within one app, row rules and assignments separate people: a client portal where each customer sees only their own tickets is the common case.

## An app without sign-in

With no `auth` block, every visitor is the same anonymous caller. She holds exactly the operations a table declares with `all`. A table with no `permissions`, or with `authenticated` or roles, answers her `404` on every door, static export included.

:::details Details of the anonymous caller

- Field `read` rules do not narrow what she sees of a readable table, but a write-only field is never returned.
- Rebuilding the knowledge index answers `404`, since nobody can be an administrator.
- An operator console mounted into the app uses the host app's sign-in and tables.

:::

## What this means for you as the operator

Sovrium writes no row policies into the database and creates no database role per person. Anyone who connects with your credential, opens the SQLite file or restores a backup reads every row. So:

- Keep the database private. Do not publish the PostgreSQL port or share `DATABASE_URL`, and give Sovrium its own database and role on a shared server.
- Treat the data directory and every backup as a master credential: they hold every row and, by default, the encryption key.
- Give a reporting tool an API key minted by a person whose rights fit the job, and read through the records API.
- Grant the `admin` role to operators only, since it reads past row rules.

:::details Coming from database row-level security

On stacks where clients connect to the database directly, the owner-only rule above is a database policy:

```sql
ALTER TABLE journal_entries ENABLE ROW LEVEL SECURITY;

CREATE POLICY owner_only ON journal_entries
  USING (created_by = current_user_id())
  WITH CHECK (created_by = current_user_id());
```

In Sovrium no client connects to the database, so the rule lives in your config, under version control, and `sovrium validate` refuses one it cannot evaluate. There is one enforcement layer, shared by every door. A tool that connects to the database directly is not restricted by it.

:::

## Limits

- Row rules compare a field with a value (`eq`, `neq`, `in`, `contains`, combined with `and` and `or`), on the table's own fields or one many-to-one relationship away. Arbitrary logic is not expressible.
- Record ids count up and can be guessed. The `404` hides whether a row exists, not the id.
- With `auth.allowSignUp: true`, sign-up reveals whether an address has an account. Closed sign-up, the default, does not. Password reset, sign-in link and sign-in code requests answer known and unknown addresses alike, in the same time.
- Automations nobody started, outgoing webhooks and scheduled jobs read whatever their config names.
- The operator console is admin-only and offers only the writes the config grants, but an admin sees every row it shows.

## Related reading

- **Table Permissions**: the role, field and row rules, with every operator and the owner-only recipe.
- **Roles & RBAC**: the built-in roles and how custom roles rank.
- **Assignments & Landing Guards**: scoping a person to the records they are assigned.
- **API Keys**: a credential that carries its owner's rights.
- **Security Hardening**: response headers, CSRF, rate limits, secrets and backups.
- **GDPR & Privacy**: data export and hard-deleting erasure.
- **Database Infrastructure**: SQLite, PostgreSQL and the data directory.
