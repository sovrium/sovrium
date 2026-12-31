# US-ADMIN-CONFIG-REFLECTION: Read the declaration tree and the serialized configuration

> **Feature Area**: Admin Dashboard — Config & Runtime Reflection
> **Schemas**:
>
> - API — `src/domain/models/api/admin/config/reflection.ts`
> - App (reflected) — `src/domain/models/app/index.ts` (`AppSchema`)
> - Redaction — `src/application/use-cases/admin/config/redact-app-config.ts`
>
> **E2E Specs**: `specs/admin/config/reflection.spec.ts`

---

## Overview

The console's Schema explorer answers "what is this instance actually running?" without a shell session on the host. It shows two things: a navigable tree of the operator's own declarations — table names and their fields, page paths, automations, forms, agents, buckets — and the whole redacted configuration as one copyable block.

These two reads publish both, so the page is configuration.

They are **two** endpoints and not one with a mode. A single endpoint would answer `?family=tables` with the declarations alone and the bare address with the declarations plus the serialized config — a response whose shape depends on a query parameter, which no generated client can express. Returning the serialized config on every family read would send the whole configuration seven times to render one page.

### Why a serialized config is not a "rendered string"

[DEC-117](../../../decisions.md) refuses a field that embeds a choice belonging to the console — a word, a sentence, an ordering meant to be read. `appJson` is the admitted other half of that rule: a pretty-printed serialization of an object the platform already publishes carries none of those, and a caller could recompute it byte-for-byte from `/api/admin/config/schema`. What the **console** cannot do is recompute it, having no `JSON.stringify` — which is exactly why the field exists rather than being composed on the page.

It lives on the record endpoint rather than on `config/schema`, so no existing caller's payload doubles for a field it never asked for.

---

## US-ADMIN-CONFIG-REFLECTION: Read the declaration tree and the serialized configuration

**As a** business admin,
**I want to** read what my instance declares, family by family, and copy the whole running configuration out,
**so that** I can answer "does this instance have the `company` column yet?" and paste the config into a bug report — without a shell session on the host.

### Responses

`GET /api/admin/config/reflection` — the page's record:

```json
{
  "appJson": "{\n  \"name\": \"support-desk\"\n}",
  "declarationCount": 5,
  "tableCount": 4,
  "pageCount": 1,
  "formCount": 0,
  "automationCount": 0,
  "agentCount": 0,
  "bucketCount": 0,
  "connectionCount": 0,
  "generatedAt": "2026-09-06T10:00:00.000Z"
}
```

`GET /api/admin/config/declarations?family=tables` — the page's rows:

```json
{
  "declarations": [{ "family": "tables", "label": "clients", "detail": "email · name" }],
  "total": 1
}
```

`label` is a declaration's `path` before its `name`, because a page is identified by the route an operator types and not by its slug. `detail` is the second level — a table's field names, an automation's trigger type — and going one level deeper than the family is what makes the tree a reflection rather than a heading list.

Every count is **flat**. A config visibility predicate names ONE record field with no path syntax, so a nested `counts.tables` would be unreachable by the gate deciding whether the Tables heading renders — and a heading over an empty box says nothing.

`family` is a closed set of seven, so a typo is a decode error naming the legal values instead of an empty tree an operator reads as "this instance declares nothing".

### Acceptance Criteria

| Spec ID                            | Criterion                                                                          | Status |
| ---------------------------------- | ---------------------------------------------------------------------------------- | ------ |
| ADMIN-CONFIG-REFLECTION-001        | The record reports the serialized config and one flat count per declared family    | ✅     |
| ADMIN-CONFIG-REFLECTION-002        | The serialized config is the REDACTED one: a declared secret literal never appears | ✅     |
| ADMIN-CONFIG-REFLECTION-003        | `?family=` returns that family's declarations, and an unknown family is refused    | ✅     |
| ADMIN-CONFIG-REFLECTION-004        | An anonymous caller gets 404 on both reads, never 401 or 403                       | ✅     |
| ADMIN-CONFIG-REFLECTION-REGRESSION | An operator walks their declaration tree and copies the running config out         | ✅     |

### Implementation References

- **API Schema**: `src/domain/models/api/admin/config/reflection.ts` (`configReflectionResponseSchema`, `configDeclarationsResponseSchema`, `configDeclarationFamilySchema`)
- **Redactor**: `src/application/use-cases/admin/config/redact-app-config.ts` (`redactAppConfigForReflection`) — NOT the env redactor next door
- **Tree derivation**: `src/application/use-cases/admin/config/config-reflection.ts` (`declarationLabel`, `declarationDetail`)
- **API Shared (audit catalog)**: `src/domain/models/api/admin/audit-log/action-catalog.ts` (`config.schema.queried`)
- **Sibling reads**: `src/application/use-cases/admin/config-read-operations.ts` — the config reads these join, served by the admin read-operation registry
- **Guard wiring**: `src/presentation/api/compose-api-routes.ts` — `authMiddleware` + `requireAdminTier`
- **E2E Spec**: `specs/admin/config/reflection.spec.ts`

---

## Implementation Notes

**Redaction is a condition of the authorisation, not a quality concern.** ADR-022 (A1) rules that "a config-reflection endpoint that leaks a secret is not a defective implementation of an authorised surface, it is an unauthorised surface". `appJson` is the serialization of the **redacted** object, never of the live one — scrubbing after stringifying would be a substring pass over a payload that has already left the redactor.

**`redactAppConfigForReflection`, not the env redactor.** The `App` object still carries `$env.X` references as unresolved literal tokens, so its exposure is a hardcoded connection literal; the sibling env endpoint is the mirror case, where resolved values are exactly what must not be emitted. Neither helper substitutes for the other.

**`Cache-Control: private, no-cache`, revalidated by `ETag`.** No shared cache may hold an admin-scoped payload that changes on every deploy, and a browser asks before it reuses its own copy, so the answer to "what is running?" is always the present one. The per-request `generatedAt` is left out of the tag.

**Both reads are audited.** A full config reflection is the broadest read available against an instance, so "who read the whole config, and when" has to be answerable after the fact.
