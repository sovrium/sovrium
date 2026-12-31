# Internal Table Naming Convention

> **Purpose**: Document Sovrium's PostgreSQL **schema-as-namespace** pattern: which schema an internal table belongs to, when (and when NOT) to add a feature prefix within a schema, and how this isolates Sovrium-internal tables from user-created tables.
>
> **Status**: ✅ Active
>
> **Last Updated**: 2026-04-30

## Table of Contents

- [Overview](#overview)
- [The Three Schemas](#the-three-schemas)
- [Within-Schema Naming Rules](#within-schema-naming-rules)
- [Why Schema-as-Namespace](#why-schema-as-namespace)
- [Things We Deliberately DO NOT Do](#things-we-deliberately-do-not-do)
- [Adding a New Internal Table](#adding-a-new-internal-table)
- [Enforcement](#enforcement)
- [References](#references)

---

## Overview

Sovrium uses **PostgreSQL schemas** (not table prefixes) to namespace tables by ownership domain. The schema name _is_ the prefix; tables within a schema use bare or feature-prefixed names depending on whether the schema is single-purpose or shared.

**The rule**:

```
<schema>.<table>            ← schema names the OWNERSHIP DOMAIN
                              table optionally prefixed when 2+ features share the schema
```

**Examples**:

| PG identifier                       | Owner                 | Why this name                          |
| ----------------------------------- | --------------------- | -------------------------------------- |
| `auth.user`                         | Better Auth (library) | Single-purpose schema; no prefix       |
| `auth.session`                      | Better Auth (library) | Single-purpose schema; no prefix       |
| `system.connections`                | Sovrium (platform)    | Bare name; single-table feature OK     |
| `system.connection_tokens`          | Sovrium (platform)    | `connection_` prefix — feature group   |
| `system.notification_subscriptions` | Sovrium (platform)    | `notification_` prefix — feature group |
| `public.contacts`                   | App author (user)     | App-defined; user owns the namespace   |

---

## The Three Schemas

### `auth.*` — Better Auth (external library contract)

Tables defined in `src/infrastructure/auth/better-auth/schema.ts`. These tables exist because Better Auth's `drizzleAdapter` expects them; their column shapes are dictated by the library's session/account/verification model.

**Why isolated**: ownership boundary. Upgrading Better Auth may change the table set or column shapes; isolating these tables in their own schema means upgrades don't risk colliding with Sovrium's own tables.

**Tables** (10): `user`, `session`, `account`, `verification`, `two_factor`, `organization`, `member`, `invitation`, `team`, `team_member`.

**Drizzle**:

```typescript
import { pgSchema } from 'drizzle-orm/pg-core'
export const authSchema = pgSchema('auth')
export const users = authSchema.table('user', {/* ... */})
```

### `system.*` — Sovrium platform

Tables defined under `src/infrastructure/database/drizzle/schema/`. These are tables Sovrium owns and manages — the platform's own ledger of connections, notifications, share-links, audit, etc.

**Why isolated**: keeps platform tables out of `public.*` so app authors can create any table name without colliding with Sovrium-internal names.

**Tables** (36, grouped by feature):

| Feature group                    | Tables                                                                                                                                                                    |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `automation_*`                   | definitions, runs, run_steps, scheduled_jobs, delayed_steps, approval_requests, state, digest_buckets, digest_items                                                       |
| `notification_*`                 | notifications, notification_subscriptions                                                                                                                                 |
| `webhook_*`                      | webhook_configs, webhook_deliveries                                                                                                                                       |
| `file_storage_*`                 | file_storage_metadata, file_storage_bytea                                                                                                                                 |
| `ai_*`                           | ai_conversations, ai_messages, ai_embeddings, ai_knowledge_sources, ai_field_cache                                                                                        |
| `user_*`                         | user_favorites, user_recent_items, user_access                                                                                                                            |
| `migration_*`                    | migration_history, migration_log, schema_checksum                                                                                                                         |
| **Bare** (single-table features) | `connections`, `connection_tokens`, `activity_logs`, `admin_digest_snapshots`, `analytics_events`, `form_submissions`, `record_comments`, `search_indexes`, `share_links` |

`admin_digest_snapshots` (`system.admin_digest_snapshots`) lands with the admin weekly digest; it is a single-table feature, so it takes a bare descriptive name rather than opening a `notification_*` member. **Per-user notification preferences are not a table**: they are columns on `auth.user`. A `notification_preferences` table stood in this list until 2026-09-25 without ever having existed.

**Drizzle**:

```typescript
export const systemSchema = pgSchema('system')
export const connections = systemSchema.table('connections', {/* ... */})
```

### `public.*` — App author (user-defined)

Tables generated from the user's app schema configuration (e.g. `app.tables[]` in `app.yaml`). Sovrium never creates tables in `public.*`; only the app author does.

**Why isolated**: the user owns the namespace. No prefix because no risk of collision — `auth.*` and `system.*` already moved out of the way.

---

## Within-Schema Naming Rules

### Rule: schema = ownership domain, prefix = intra-schema feature group

A table's PG name has two parts. The **schema** declares ownership; the **table name** declares identity. Choose the table name to read well _given_ the schema:

| Pattern                       | When to use                                                 | Why                               |
| ----------------------------- | ----------------------------------------------------------- | --------------------------------- |
| `<schema>.<feature>_<entity>` | 2+ tables in the schema share a feature                     | Disambiguates within the schema   |
| `<schema>.<entity>`           | The feature is single-table OR the schema is single-purpose | Schema name already disambiguates |

**Examples of correct application**:

✅ `system.notification_subscriptions` — `notification_*` is a multi-table group inside the polyglot `system` schema; the prefix disambiguates from `automation_*`, `webhook_*`, etc.

✅ `system.share_links` — single-table feature inside `system`; bare name is fine because no other `share_*` tables exist.

✅ `auth.user` — single-purpose schema; bare name reads correctly because every reader knows the schema's purpose.

❌ `auth.auth_user` — redundant. The schema namespace already says "auth"; doubling it adds noise.

❌ `system.user` — ambiguous. Could be a CRM `user` or auth `user`. The `system` schema is shared; bare names that overlap with other domains need a prefix.

---

## Why Schema-as-Namespace

### Schemas are PostgreSQL's namespacing primitive

`auth.user` and `public.user` can coexist; PG resolves them via the `search_path`. Using schemas (not prefixes) lets the database do disambiguation work for us — no string-building needed in queries that work with the default `search_path`.

### Schemas have operational primitives that prefixes don't

Operations that treat a schema as a unit:

- `pg_dump --schema=auth` — backup auth state independently
- `GRANT USAGE ON SCHEMA auth TO some_role` — schema-level access control
- `ALTER DEFAULT PRIVILEGES IN SCHEMA system ...` — propagate grants to future tables
- Future RLS policies that scope per-schema

A `_sovrium_auth_*` prefix gets none of this — it's a string, not a database object.

### Ownership domains map cleanly to schemas

| Schema   | Owner                          | Implication                             |
| -------- | ------------------------------ | --------------------------------------- |
| `auth`   | Better Auth's library contract | Schema shape changes when we upgrade BA |
| `system` | Sovrium platform team          | We own the migrations, indexes, columns |
| `public` | App author (Sovrium user)      | They own the table names, columns, data |

A change in one ownership domain doesn't risk colliding with another.

---

## Things We Deliberately DO NOT Do

### ❌ DO NOT add an `auth_` prefix to tables in `auth.*`

```typescript
// ❌ INCORRECT - the schema namespace already does the prefix's work
authSchema.table('auth_user', {/* ... */})
// Reads: "auth dot auth user" — redundant, three names for one entity
// (Better Auth model: 'user', PG table: 'auth_user', Drizzle var: 'users')

// ✅ CORRECT - schema names the domain, table names the entity
authSchema.table('user', {/* ... */})
// Reads: "auth dot user" — schema already disambiguates from any other 'user' table
```

### ❌ DO NOT collapse `auth.*` into `system.auth_*`

```typescript
// ❌ INCORRECT - blurs the ownership boundary
systemSchema.table('auth_user', {/* ... */})
// Now Sovrium's schema mixes BA-owned and Sovrium-owned tables;
// upgrades to Better Auth become harder to reason about; we lose
// `pg_dump --schema=auth` and per-schema GRANTs as primitives.

// ✅ CORRECT - keep the ownership domains separate
authSchema.table('user', {/* ... */}) // BA owns this
systemSchema.table('connections', {/* ... */}) // Sovrium owns this
```

### ❌ DO NOT prefix bare tables in `system.*` just for visual consistency

```typescript
// ❌ INCORRECT - no other share_* tables exist; the prefix adds nothing
systemSchema.table('share_links_links', {/* ... */})

// ✅ CORRECT - bare name is fine when the feature is single-table
systemSchema.table('share_links', {/* ... */})
```

The prefix has a _purpose_: disambiguating two features that share a schema. Adding it where there's nothing to disambiguate is cargo-cult naming.

### ❌ DO NOT create new schemas casually

`auth` and `system` exist because they map to distinct ownership domains. A new schema is justified when:

- A new **external library contract** lands and owns its own table set (rare)

A new schema is NOT justified by:

- "We have 5+ tables for feature X" — use `feature_*` prefix in `system.*` instead
- "We want to GROUP these tables together" — that's what the prefix is for
- "Each customer needs their own tables" — customers of one app are organisations in one database, told apart by a column ([ADR-185](../decisions/185-customer-organisations-on-better-auth.md))

---

## Adding a New Internal Table

Follow this decision tree:

1. **Is this a Better Auth managed table?** → Add to `auth.*` (`src/infrastructure/auth/better-auth/schema.ts`). Use the BA model name verbatim. Update the `drizzleSchema` mapping in `auth.ts`.

2. **Is this a Sovrium platform table?**
   - **Part of an existing feature group?** (e.g. you're adding a 3rd notification table) → Use the existing prefix. Place in the same schema file as the siblings.
   - **2+ tables for a NEW feature?** → Add a new prefix. Create a new file `src/infrastructure/database/drizzle/schema/<feature>.ts`.
   - **Single-table feature?** → Use a bare descriptive name. Place in a single-purpose file.

3. **Is this a user-defined / app-defined table?** → It belongs in `public.*` and is generated from app config — not added by hand to the schema files.

4. **How is it held to one customer organisation?** → Write its row in `scripts/baselines/organization-engine-tables.json` (the verdicts are in [ADR-185](../decisions/185-customer-organisations-on-better-auth.md) D5). `Organization Door Census` fails until it has one.

After adding:

```bash
bun run db:generate    # generate the migration
bun run db:migrate     # apply locally
bun run typecheck      # ensure imports compile
bun run lint           # ensure boundaries pass
```

---

## Enforcement

**Currently**: code review + this doc.

**Planned** (not implemented):

- A `bun run progress` content check that flags new `pgTable(...)` calls outside `auth.*`/`system.*` (i.e. accidentally falling back to `public.*`)
- A linter rule that flags `<schema>.<schema_name>_*` patterns (e.g. `auth.auth_user`) as redundant prefixing

Until then, reviewers should:

- Verify new platform tables go through `systemSchema.table(...)` not bare `pgTable(...)`
- Verify new BA tables go through `authSchema.table(...)` and update the `drizzleSchema` mapping
- Verify the table NAME (second arg) doesn't redundantly repeat the schema name
- Verify a new prefix isn't introduced when 0 sibling tables exist (use a bare name)

---

## References

### Related Documentation

- **Database Access Strategy** — `@docs/architecture/patterns/database-access-strategy.md` (internal vs user table access patterns)
- **Soft Delete by Default** — `@docs/architecture/patterns/soft-delete-by-default.md` (`deleted_at` is intrinsic to all internal tables)
- **Better Auth Integration** — `@docs/infrastructure/framework/better-auth.md` (schema isolation rationale + `usePlural: false` GitHub #5879 fix)
- **Drizzle ORM** — `@docs/infrastructure/database/drizzle.md` (`pgSchema` usage, repository pattern)

### External References

- [PostgreSQL Schemas](https://www.postgresql.org/docs/current/ddl-schemas.html)
- [Drizzle: Schemas](https://orm.drizzle.team/docs/sql-schema-declaration#schemas)
- [Better Auth: Database Configuration](https://www.better-auth.com/docs/concepts/database)

### Schema Files

- `src/infrastructure/auth/better-auth/schema.ts` — `auth.*` tables (10)
- `src/infrastructure/database/drizzle/schema/` — `system.*` tables (35, grouped by file per feature)

### Quick Reference

| Question                            | Answer                                                                                |
| ----------------------------------- | ------------------------------------------------------------------------------------- |
| New Better Auth table?              | `authSchema.table('<name>', ...)`; update `drizzleSchema` mapping                     |
| New Sovrium feature with 2+ tables? | `systemSchema.table('<feature>_<entity>', ...)`; new file under `schema/<feature>.ts` |
| New Sovrium feature with 1 table?   | `systemSchema.table('<entity>', ...)`; bare name                                      |
| Why no `auth.auth_user`?            | Schema name already does the prefix's job — redundant                                 |
| Why not `system.auth_user`?         | Blurs ownership boundary; loses per-schema operational primitives                     |
| Why no `_sovrium_*` prefix?         | The `pgSchema` pattern covers it                                                      |
