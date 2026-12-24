# Security Model

> Who can reach your data and through which door: the database stays private, every read and write passes the engine's checks, and an owner-only row rule is a few lines of config.

Use when the person asks: "each person should see only their own entries", "can someone read the database directly?", "what can an API key or an AI client reach?", "is my data safe if I share the app?".

## Operation

`set_access` decides who may see, add, change or delete a kind of thing, or see or change one detail (`{ entity: Journal entries, can: see, who: signed-in }`). Owner-only rows have no operation yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] } # a created-by field needs sign-in
tables:
  - name: journal_entries
    fields:
      - { id: 1, name: title, type: single-line-text, required: true }
      - { id: 2, name: created_by, type: created-by } # stamped by the engine, never from the request
    permissions:
      { read: authenticated, create: authenticated, update: authenticated, delete: authenticated }
    rowLevelPermissions:
      read: { when: { field: created_by, operator: eq, value: $currentUser.id } }
      write: { when: { field: created_by, operator: eq, value: $currentUser.id } }
      delete: { when: { field: created_by, operator: eq, value: $currentUser.id } }
```

No browser, script or AI ever connects to the database. Everything goes through the engine, which checks the same rules on every door.

## Who can reach what

- **A visitor who is not signed in** holds nothing and reaches the pages, forms and records the config opens to `all`, and no row a rule naming the signed-in person scopes.
- **A signed-in person** holds a session cookie and reaches what her role, groups and assignments grant, narrowed by each table's row and field rules.
- **A script or service** holds an API key, valid one year unless minted for less, and reaches what the person who minted it may reach, resolved again on every request, except account management.
- **An AI client** holds an API key, or an OAuth access token a person authorised, presented to the MCP endpoint. It reaches the same as that person; an MCP tool is one more door, not a wider one.
- **A person holding the `admin` role** (or the top custom role) reaches every row of every table, past row-level rules, and the operator console at `/_admin`.
- **The operator** holds `DATABASE_URL` or the data directory, the encryption key, the server and its backups, and reaches everything directly: the one principal no rule constrains.
- An API key never reaches account management (`/api/auth/admin/*`), the organisation or its groups, notification preferences or account deletion. Those answer a key `404`.
- No route accepts SQL or forwards a query as written, and no configuration changes over HTTP. The browser receives HTML and JSON already filtered for the person asking.

## Constraints for the operator

Sovrium writes no row policies into the database and creates no database role per person. Anyone who connects with your credential, opens the SQLite file or restores a backup reads every row. So:

- Keep the database private. Do not publish the PostgreSQL port or share `DATABASE_URL`, and give Sovrium its own database and role on a shared server.
- Treat the data directory and every backup as a master credential: they hold every row and, by default, the encryption key.
- Give a reporting tool an API key minted by a person whose rights fit the job, and read through the records API.
- Grant the `admin` role to operators only, since it reads past row rules.
- What each read and write checks: **Security Model: Read and Write Checks**. Its limits: **Security Model: Limits**.

## Prove it live

`sovrium check app.yaml --as member` prints `they see only the records whose Created by is $currentUser.id`; signed in as another member, someone else's entry answers `404`.
