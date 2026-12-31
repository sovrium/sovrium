# US-ADMIN-CONFIG-SCHEMA: Read the live App configuration this instance booted from

> **Feature Area**: Admin Dashboard — Config & Runtime Reflection
> **Schemas**:
>
> - API — `src/domain/models/api/admin/config/schema.ts`
> - API shared (audit emit) — `src/domain/models/api/admin/audit-log/action-catalog.ts` (`config.schema.queried`)
>
> **API Routes**:
>
> - `GET /api/admin/config/schema`
>
> **Dashboard surface**: `/_admin/changelog?view=current` — the `?view=current` half of the Changelog page. The route's own criteria are [`US-ADMIN-CONSOLE-DASHBOARD-CHANGELOG`](../console/dashboard/changelog.md); the ones below are properties of the authorised surface rather than of the URL that serves it
> **E2E Specs**: `specs/admin/config/schema.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

An operator debugging a live Sovrium instance has one question: **what configuration is this process actually running?** The config file lives in git, but git holds what was _authored_, not what was _deployed_ — and the two diverge for entirely mundane reasons: a deploy that did not land, a rollback, an image built from a different branch, an `app.yaml` overridden at mount time.

`GET /api/admin/config/schema` answers it: the live `App` object the instance booted from, reflected back to an admin, **secrets redacted**. The console renders it as a navigable tree over the config families — tables and their fields, pages, automations, forms, agents, buckets — with a **Declarations by family** card beneath, on the Changelog's current-configuration view (`/changelog?view=current`). The card gives one figure per declared family and an **Export JSON** button that downloads the whole configuration as a file; it never prints the document itself, which can run to several megabytes.

### Authorisation — ADR-022

This surface rests on [ADR-022](../../../../architecture/decisions/022-admin-dashboard-operational-data-console.md) (A1):

> Reading the running configuration is **observability**; mutating it is **authoring**.

A1 authorises exactly two surfaces — this one and [`US-ADMIN-CONFIG-ENV`](./env.md) — and bounds them exhaustively. A surface authorised under A1 has **no edit affordance in the UI, no write endpoint, no draft, no version ledger, no history, no diff, and no preview or sandbox.** Each of those is authoring or authoring's apparatus, and a surface that acquires any one of them has left the authorisation and needs its own decision. Configuration is authored in `app.ts` / `app.yaml`, committed to git, validated at boot, and never mutated at runtime.

This story therefore carries an acceptance criterion (`ADMIN-CONFIG-SCHEMA-013`) asserting the page offers **no** mutation affordance. It is the boundary condition of the authorisation.

---

## Redaction is a condition of the authorisation, not an implementation detail

A1, verbatim:

> a config-reflection endpoint that leaks a secret is **out of contract** — it is not a defective implementation of an authorised surface, it is an unauthorised surface.

So the redaction criteria below are not quality-of-implementation criteria. Any one of them failing means the surface must not ship.

### Why `redactSecretsForApp`

`$env.X` references are resolved at **use** time, per call site, and **never at boot into the `App` object**. The in-memory `App` therefore holds the literal token `'$env.STRIPE_KEY'`, not the credential it names. A redactor of _resolved env values_ (`redactSecretsForEnv`) has nothing to match there; `redactSecretsForApp` also matches the literals a connection declares.

**`$env.X` tokens survive redaction by design.** A variable _name_ is not a credential, and showing it is what tells the operator which variable feeds the field — precisely the observability A1 authorises. `ADMIN-CONFIG-SCHEMA-004` asserts the token is present for exactly this reason.

**A redaction test written against a config that uses `$env.` everywhere proves nothing.** With every credential referenced through `$env.` there is nothing to redact, and a naive assertion passes vacuously. The spec fixture deliberately hardcodes a **literal** secret at each of the four `SECRET_PROP_KEYS_BY_TYPE` variants alongside an `$env`-referencing one, and every redaction criterion is paired with a positive control (a non-secret sibling that MUST be present) so it cannot pass against an empty or 404 body.

### Redaction is by path

`/api/admin/config/schema` redacts **by path**, not by value match. A path that holds a credential is masked with a placeholder, whatever the value is: the secrets, passwords and headers of an action at any nesting depth, the webhook trigger's own credentials, a table webhook's, a connection's extra parameters, a declared env default. `redactSecretsForApp` stays in the pipeline as the _second_ pass: it catches an env value that appears somewhere unexpected.

**Key-name matching is not used**: `key` is overwhelmingly non-secret elsewhere (`app.env[].key`, `agents/knowledge.ts`, `pages/vars.ts`, `systemSources/index.ts`), so a name-based sweep would mask ordinary values.

The criteria below are split **one per family** deliberately (`ADMIN-CONFIG-SCHEMA-004` to `-008`), so a failure names the family.

### The shell holds the same rule

The console shell around the page serialises no credential either, on any admin surface. That shell-wide invariant is specified with the shell, in `specs/admin/console/dashboard/shell-spa.spec.ts`. `ADMIN-CONFIG-SCHEMA-014` covers the page-scoped half.

---

## US-ADMIN-CONFIG-SCHEMA: Read the live App configuration this instance booted from

**As a** Sovrium admin, **I want to** read the configuration this instance actually booted from — with every credential redacted — **so that** I can confirm a deploy landed, see which tables, pages and automations are live, and diagnose a misbehaving instance without shelling into the host.

**As a** Sovrium operator, **I want to** navigate that configuration as a tree rather than as one wall of YAML, **so that** I can find the one automation or field definition I am debugging without reading the whole file.

### API Contract

| Endpoint                   | Method | Auth             | Notes                                                                                                                                                                                                |
| -------------------------- | ------ | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/admin/config/schema` | GET    | admin / operator | Returns `ConfigSchemaResponse`. Anti-enumeration 404 for any non-admin tier. `Cache-Control: no-store`. Emits `config.schema.queried` (`resource.type='config'`, severity `info`, result `success`). |

There is **no** `POST`, `PUT`, `PATCH` or `DELETE` on this path, and adding one leaves the A1 authorisation.

### Response shape (canonical — `src/domain/models/api/admin/config/schema.ts`)

```jsonc
{
  "app": {
    "name": "partner",
    "tables": [{ "name": "clients", "fields": [{ "name": "email", "type": "single-line-text" }] }],
    "connections": [
      { "name": "stripe", "type": "apiKey", "props": { "key": "***" } },
      {
        "name": "google",
        "type": "oauth2",
        "props": { "clientId": "public-id", "clientSecret": "$env.GOOGLE_OAUTH_CLIENT_SECRET" },
      },
    ],
  },
  "generatedAt": "2026-08-14T10:14:32.000Z",
}
```

`app` is typed as an opaque record on purpose. `AppSchema` (Effect Schema) is the single source of truth for the config surface; mirroring it in the wire contract would create a second definition that drifts silently. The payload's shape is guaranteed upstream: `AppSchema` decoded it before the process finished booting.

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                                      | Status |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-CONFIG-SCHEMA-001                   | `admin` role receives 200 whose `app` reflects the booted config: the app name, every declared table, and every declared page path are present                                                                                                 | ✅     |
| ADMIN-CONFIG-SCHEMA-002                   | Unauthenticated caller receives 404 (not 401/403) per anti-enumeration                                                                                                                                                                         | ✅     |
| ADMIN-CONFIG-SCHEMA-003                   | `member` role receives 404 (not 403) per anti-enumeration                                                                                                                                                                                      | ✅     |
| ADMIN-CONFIG-SCHEMA-004                   | A hardcoded literal at each of the four connection secret props (`clientSecret`/`key`/`password`/`token`) is absent from the response body, while the `$env.X` token and non-secret siblings (`clientId`, `username`, `header`) remain visible | ✅     |
| ADMIN-CONFIG-SCHEMA-005                   | A hardcoded literal at `app.automations[].trigger.secret` and at `app.automations[].trigger.auth.{token,key,secret,password}` is absent from the response body                                                                                 | ✅     |
| ADMIN-CONFIG-SCHEMA-006                   | A hardcoded literal at `app.automations[].actions[].props.secret` (`crypto/hmac`) is absent from the response body, including when the action is nested inside a `loop`/`path` branch                                                          | ✅     |
| ADMIN-CONFIG-SCHEMA-007                   | A hardcoded literal at `app.tables[].webhooks[].auth.{secret,key,token}` is absent from the response body                                                                                                                                      | ✅     |
| ADMIN-CONFIG-SCHEMA-008                   | A credential embedded in a free-form `headers` record on an HTTP action is absent from the response body                                                                                                                                       | ✅     |
| ADMIN-CONFIG-SCHEMA-009                   | Response sets `Cache-Control: no-store`                                                                                                                                                                                                        | ✅     |
| ADMIN-CONFIG-SCHEMA-010                   | Each successful call emits a `config.schema.queried` audit entry with `resource.type='config'`, severity `info`, result `success`, and the caller's actor block                                                                                | ✅     |
| ADMIN-CONFIG-SCHEMA-011                   | The config explorer renders a navigable tree naming each declared config family: tables (with their fields), pages, automations, forms, agents, buckets                                                                                        | ✅     |
| ADMIN-CONFIG-SCHEMA-012                   | The config explorer summarises the configuration in a bounded card of per-family figures and hands the whole of it over as a JSON export, rather than printing it on the page                                                                  | ✅     |
| ADMIN-CONFIG-SCHEMA-013                   | The config explorer presents configuration as read-only: it states where configuration is authored, and offers only read affordances: a summary and an export, no textbox, no form, no submitting control                                      | ✅     |
| ADMIN-CONFIG-SCHEMA-014                   | No hardcoded config literal appears anywhere in the rendered HTML of the config explorer, nor in the configuration it binds or exports. Redaction happens server-side, before serialisation, not by masking in the UI                          | ✅     |
| ADMIN-CONFIG-SCHEMA-015                   | An env var declared `secret: false` renders its default verbatim, as the annotation of `EnvVarSchema.secret` promises                                                                                                                          | ✅     |
| ADMIN-CONFIG-SCHEMA-016                   | A default is redacted when `secret: true` AND when `secret` is omitted: a config that says nothing about a variable has its default hidden                                                                                                     | ✅     |
| ADMIN-CONFIG-SCHEMA-ENV-SECRET-REGRESSION | The schema explorer shows a declared-visible default and still hides both kinds of secret                                                                                                                                                      | [ ]    |
| ADMIN-CONFIG-SCHEMA-REGRESSION            | An admin signs in, opens the config explorer, reads the tree and the raw config, confirms no credential is present on the page or in the endpoint body, and finds their `config.schema.queried` entry in the audit log                         | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                                       | Spec file                           |
| ----------------------------------------------------------------------------------- | ----------------------------------- |
| ADMIN-CONFIG-SCHEMA-001 .. ADMIN-CONFIG-SCHEMA-016 + ADMIN-CONFIG-SCHEMA-REGRESSION | `specs/admin/config/schema.spec.ts` |

### Implementation References

- **API Schema**: `src/domain/models/api/admin/config/schema.ts` (`configSchemaResponseSchema`, `REDACTION_PLACEHOLDER`)
- **API Shared (audit catalog)**: `src/domain/models/api/admin/audit-log/action-catalog.ts` (`config.schema.queried`)
- **Redactor**: `src/application/use-cases/automations/redact-secrets.ts` (`redactSecretsForApp` — second pass); the path-based first pass is `src/application/use-cases/admin/config/redact-app-config.ts`
- **Route registration**: `src/presentation/api/admin/overview-routes.ts` (`chainAdminRoutes`)
- **Guard wiring**: `src/presentation/api/compose-api-routes.ts` — `authMiddleware` + `requireAdminTier`, pattern at the `/api/admin/config/version` pair
- **Dashboard surface**: the Changelog page's `?view=current` half. Page-level 404-for-non-admin is inherited from the mount (`src/presentation/api/admin/mounted-app-routes.ts`).
- **Developer nav**: `src/domain/models/app/admin/admin-developer-nav.ts` (`DEVELOPER_NAV_PAGES`) — the row contract is `{ key, label, href }` and explicitly **icon-free**. The nav row itself is covered by `US-ADMIN-CONSOLE-DASHBOARD-DEVELOPER-DOCS`.
- **E2E Spec**: `specs/admin/config/schema.spec.ts`

---

## Out of scope

- **Any write path.** No draft, no publish, no restore, no diff, no preview. A1 names each of these and refuses it; D2 (config is code-only) holds.
- **A third introspection surface.** A1's two-surface list "is the authorisation, not an illustration of it" — a third takes its own decision.
- **`app.env[]` reflection** — that is [`US-ADMIN-CONFIG-ENV`](./env.md), the sibling A1 surface.

### How the page is built (DEC-117)

The declaration tree binds `/api/admin/config/declarations` once per family as a system row template. The seven family headings gate on counts: `{ field: tableCount, gt: 0 }` and its six siblings, which is why the reflection record publishes one flat count per family rather than nesting them — a config visibility predicate names ONE field and has no path syntax.

Redaction happens before `appJson` is serialized; `ADMIN-CONFIG-REFLECTION-002` pins it at the payload boundary, and `-014` on the rendered page.
