# US-ADMIN-CONFIG-ENV: Read which declared environment variables this instance actually resolved

> **Feature Area**: Admin Dashboard — Config & Runtime Reflection
> **Schemas**:
>
> - API — `src/domain/models/api/admin/env/env.ts`
> - App (reflected) — `src/domain/models/app/env/index.ts` (`EnvVarSchema`)
> - API shared (audit emit) — `src/domain/models/api/admin/audit-log/action-catalog.ts` (`config.env.queried`)
>
> **API Routes**:
>
> - `GET /api/admin/env`
>
> **Dashboard surface**: `/_admin/env`
> **E2E Specs**: `specs/admin/config/env.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

An automation fails in production. The operator's first hypothesis is always the same: _is `STRIPE_API_KEY` actually set on this box, or is it silently falling back to a default?_ Today that question costs a shell session, and the answer is invisible from the console even though the runtime resolved it seconds ago.

`GET /api/admin/env` answers it without ever showing a value. For each variable the app **declares** in `app.env[]` it reports the key, its description, whether it is required, whether a default is declared — and then the two facts the operator actually came for: **is it set**, and **which rung supplied it**. `/_admin/env` renders that as a status list.

### Authorisation — ADR-022

One of the two surfaces [ADR-022](../../../../architecture/decisions/022-admin-dashboard-operational-data-console.md) (A1) authorises under the same invariant:

> Reading the running configuration is **observability**; mutating it is **authoring**.

Same exhaustive bound: **no edit affordance, no write endpoint, no draft, no version ledger, no history, no diff, no preview or sandbox.** There is no way to _set_ a variable from this page, and adding one leaves the authorisation. That boundary is asserted, not assumed — `ADMIN-CONFIG-ENV-011`.

### Scope — declared variables, not the process environment

This endpoint enumerates `app.env[]`: the variables **the app declares it uses**. It is emphatically **not** a dump of `process.env`.

That distinction is load-bearing. `process.env` on a hosted instance carries the database URL, the auth secret, the storage credentials, the platform's own injected variables — an inventory that is both larger than the app and none of the console's business. Reflecting the declared set answers the operator's question ("is the thing my automation needs present?") while keeping the surface bounded by the operator's own config. A variable the app never declared is not missing from this page by oversight; it is out of scope by construction.

---

## Values are never returned

### `redactSecretsForEnv` here, `redactSecretsForApp` next door

The sibling surface [`US-ADMIN-CONFIG-SCHEMA`](./schema.md) reflects the `App` object, in which `$env.X` references are still **unresolved literal tokens** — so its exposure is a hardcoded connection literal, and its redactor must be `redactSecretsForApp`. This endpoint is the mirror case: it is built **from the resolved env lookup**, so resolved values are exactly what it must never emit, and `redactSecretsForEnv` is the matching helper.

Neither substitutes for the other. Each endpoint uses the helper that matches the literals its own payload carries.

### No field in this response can hold a value

The strongest guarantee is structural, not procedural: the response shape has **no field** capable of carrying a value the operator did not authorise. `masked` is typed `z.literal('***').nullable()` — the contract refuses a raw string, so a resolved OS-environment value cannot be smuggled through it even by mistake. A unit test asserts the field list exactly.

DEC-083's `defaultValue` is the one admitted string field: it is emitted only for a variable the author marked `secret: false`, under a marker that defaults to secret. A resolved OS value has no field at all.

`redactSecretsForEnv` remains the defence-in-depth final pass over the value-bearing surface; it is not the primary mechanism, because there is nothing left for it to catch.

### Why `hasDefault` always, and the default VALUE only when the author marked it non-secret

A declared default is a plaintext literal a config author may reach for as a fallback credential, and by `buildEnvLookup` it is a **resolved** value whenever it wins — precisely the case an echo would expose. So the value is not echoed on the hope that no operator ever puts a credential there: `EnvVarSchema` carries a `secret` marker (DEC-083), and `defaultValue` is emitted for exactly the variables an author marked `secret: false` (`-014`).

The two fields are not redundant. `hasDefault` answers "is there a fallback at all?" for **every** variable and pairs with `source: 'default'` to say whether that fallback is currently in force — a diagnostic that must keep working for the credentials, which are the majority. `defaultValue` only adds the literal where the author has taken responsibility for it. Because `hasDefault` stays unconditional, a missing `defaultValue` is never ambiguous: it means _withheld_, never _absent_.

The marker's polarity is the safety property: it **defaults to `true`**, so a config that does not use it withholds every default (`-015`).

### The fixed mask, and why it is not length-preserving

`masked` is the constant `'***'` when a value resolved and `null` when it did not. It is **fixed-width on purpose**: a mask of `'*'.repeat(value.length)` would be a length oracle — across a handful of keys, enough to fingerprint which credential format a provider issues. The literal matches what `redactSecretsForEnv` substitutes, so the two masking paths agree rather than presenting the operator with two different notions of "hidden".

### Substring scrubbing is a blunt instrument — scope it

`redactSecretsForEnv` works by `split(secret).join('***')` over **every** string leaf it is handed. Applied blindly to this payload it corrupts the operator's own vocabulary: an instance with `TIER=PROD` set would have the declared key `PROD_API_BASE` rewritten to `***_API_BASE`, and any description mentioning `PROD` mangled with it — turning a diagnostic page into an unreadable one, in exactly the incident where the operator needs to read it.

`key`, `description` and `required` are config-declared **identifiers** and are emitted verbatim. `ADMIN-CONFIG-ENV-008` asserts this with a fixture built so a blanket scrub would visibly corrupt the payload.

### `is-set` must not be derived from the lookup

`buildEnvLookup` is **lossy for this question**: it collapses "unset" and "set to the empty string" to the same `''` (`resolve-env-vars.ts`). The status must be read from `processEnv[key]` directly — `!== undefined && !== ''` — not inferred from the lookup's output. `ADMIN-CONFIG-ENV-004` covers the empty-string case specifically, because that is the one a lookup-derived implementation gets wrong.

The resolution order the `source` field reports mirrors `buildEnvLookup` exactly: OS environment (when non-empty) → declared `default` → nothing.

---

## US-ADMIN-CONFIG-ENV: Read which declared environment variables this instance actually resolved

**As a** Sovrium admin, **I want to** see every environment variable my app declares, with whether this instance resolved a value and from where, **so that** I can tell a missing credential apart from a wrong one without shelling into the host and without ever displaying the secret.

**As a** Sovrium operator, **I want to** see which variables are coasting on a declared default rather than being set on this box, **so that** I can catch a staging fallback silently running in production.

### API Contract

| Endpoint         | Method | Auth             | Notes                                                                                                                                                                                          |
| ---------------- | ------ | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/admin/env` | GET    | admin / operator | Returns `EnvConfigResponse`. Anti-enumeration 404 for any non-admin tier. `Cache-Control: no-store`. Emits `config.env.queried` (`resource.type='config'`, severity `info`, result `success`). |

No write verb exists on this path.

### Response shape (canonical — `src/domain/models/api/admin/env/env.ts`)

```jsonc
{
  "variables": [
    {
      "key": "STRIPE_API_KEY",
      "description": "Stripe secret key for the billing automation",
      "required": true,
      "hasDefault": false,
      "isSet": true,
      "source": "environment",
      "masked": "***",
    },
    {
      "key": "PORT",
      "required": false,
      "hasDefault": true,
      "isSet": true,
      "source": "default",
      "masked": "***",
    },
    {
      "key": "OPTIONAL_WEBHOOK_URL",
      "required": false,
      "hasDefault": false,
      "isSet": false,
      "source": "unset",
      "masked": null,
    },
  ],
  "requiredUnset": [],
  "generatedAt": "2026-08-14T10:14:32.000Z",
}
```

`variables` reflects `app.env[]` **in declaration order** — the operator's own grouping in `app.ts` is itself information, and re-sorting alphabetically would destroy it for no gain. An app declaring no `env` block yields `[]`, never `null`: "this app declares no variables" is an answer, and it is a different answer from "this endpoint could not tell you".

`required` is resolved to its documented default of `true` when the config omits it, so consumers never branch on `undefined`.

### An empty default, and the variable nobody set

An empty default supplies nothing, so `-018` reports it as no default (`hasDefault: false`, `defaultState: 'none'`). `-020` names each required, unset variable once, above the list, from the `requiredUnset` array on the read (a config page cannot filter `variables` on two fields at once).

The boot check reads the declaration, not the value: it refuses a required variable with no `default` key, and an empty default satisfies it.

### The table

The page shows the declared variables as one table named "Declared environment variables", with five columns — Variable, Used by, Required ("Required" / "Optional"), Status ("Set" / "Not set") and Source ("From the environment" / "From the declared default" / "—") — and a "Search variables" box above it that narrows the rows by any cell text. The required-unset alert stays above the table and the sentence saying where values are configured stays under it. The page states facts about a variable, never a value, and an unreferenced variable reads "—" under Used by. `-010`, `-015`, `-016`, `-018`, `-019` and `-020` assert the table.

**Status and Required facets.** The grid's source holds the whole result set, so the grid tests its rows against every published condition itself (`APP-PAGES-DATATABLE-NO-MATCH-006`). Two selects publish one each: "Filter by status" ("All statuses" / "Set" / "Not set") publishing `isSet eq true|false`, and "Filter by requirement" ("Required and optional" / "Required" / "Optional") publishing `required eq true|false`. They narrow together with each other and with the search box, and their empty choices restore every row (`-021`, `-022`).

**The places, in words.** Pressing a Used by count (`-023`) lists each place as an operator would say it: the outermost named entry by its declared label, else its name made readable, then each inner named entry as its kind and name, then the setting in words (« New order — tell the carrier → action Send dispatch, URL », « Orders → webhook Billing bearer, Auth token », « CRM → Client secret »). A declared label is not in the path, so the read carries the words: `usedByPlaces`, one `{ kind, noun, words }` per `usedBy` entry, in the same order (`-025`): `kind` is the stable singular key a client filters on, `noun` the reader's word for it (`-027`). The count is a disclosure, a 24px target on a 36px row that says whether it is open and keeps its places inside its box (`-026`).

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Status |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-CONFIG-ENV-001          | `admin` role receives 200 listing every variable declared in `app.env[]`, in declaration order, with key / description / required / hasDefault reflected from the config                                                                                                                                                                                                                                                                                                                                              | ✅     |
| ADMIN-CONFIG-ENV-002          | Unauthenticated caller receives 404 (not 401/403) per anti-enumeration                                                                                                                                                                                                                                                                                                                                                                                                                                                | ✅     |
| ADMIN-CONFIG-ENV-003          | `member` role receives 404 (not 403) per anti-enumeration                                                                                                                                                                                                                                                                                                                                                                                                                                                             | ✅     |
| ADMIN-CONFIG-ENV-004          | `isSet` / `source` distinguish the three rungs: a variable set in the OS environment reports `environment`; one falling back reports `default`; one with neither reports `unset`. A variable set to the EMPTY STRING reports `unset`, not `environment`                                                                                                                                                                                                                                                               | ✅     |
| ADMIN-CONFIG-ENV-005          | No resolved value appears anywhere in the response body: a variable whose OS value is a distinctive literal is reported with `masked: "***"` and that literal is absent                                                                                                                                                                                                                                                                                                                                               | ✅     |
| ADMIN-CONFIG-ENV-006          | A secret declared as `app.env[].default` is absent from the response body even when the OS variable IS set (the case `buildEnvLookup` does not put in the redaction list)                                                                                                                                                                                                                                                                                                                                             | ✅     |
| ADMIN-CONFIG-ENV-007          | `masked` is the fixed constant `"***"` regardless of the underlying value's length: it is not a length oracle                                                                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| ADMIN-CONFIG-ENV-008          | Masking does not corrupt config-declared identifiers: a declared key and description whose text contains another variable's resolved value are returned verbatim                                                                                                                                                                                                                                                                                                                                                      | ✅     |
| ADMIN-CONFIG-ENV-009          | An app declaring no `env` block returns an empty `variables` array with 200, not `null` and not 404                                                                                                                                                                                                                                                                                                                                                                                                                   | ✅     |
| ADMIN-CONFIG-ENV-010          | `/_admin/env` renders the declared variables as one table, one row per variable, whose Status column reads "Set" or "Not set" and whose Source column names the rung that supplied it ("From the environment", "From the declared default", or "—"); the "Search variables" box above it narrows the rows by any cell text                                                                                                                                                                                            | ✅     |
| ADMIN-CONFIG-ENV-011          | `/_admin/env` presents the variables as read-only: it states where variables are configured, and offers only read affordances: no textbox, no form, no submitting control                                                                                                                                                                                                                                                                                                                                             | ✅     |
| ADMIN-CONFIG-ENV-012          | No resolved value appears anywhere in the rendered HTML of `/_admin/env`: masking happens server-side, before serialisation                                                                                                                                                                                                                                                                                                                                                                                           | ✅     |
| ADMIN-CONFIG-ENV-013          | Each successful call emits a `config.env.queried` audit entry with `resource.type='config'`, severity `info`, result `success`, and the caller's actor block                                                                                                                                                                                                                                                                                                                                                          | ✅     |
| ADMIN-CONFIG-ENV-REGRESSION   | An admin signs in, opens `/_admin/env`, sees which declared variables are set and from where, confirms no value is present on the page or in the endpoint body, and finds their `config.env.queried` entry in the audit log                                                                                                                                                                                                                                                                                           | ✅     |
| ADMIN-CONFIG-ENV-REGRESSION-2 | The env read is attributable to the operator who made it — a `config.env.queried` entry carries that caller's actor id and the `operator` role                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| ADMIN-CONFIG-ENV-014          | A variable declaring `default` AND `secret: false` returns that default verbatim as `defaultValue`, while a sibling declaring a `default` with the marker OMITTED returns `hasDefault: true` and NO `defaultValue`. One payload holds both branches, so neither can pass by the projection being uniformly on or uniformly off                                                                                                                                                                                        | ✅     |
| ADMIN-CONFIG-ENV-015          | An explicit `secret: true` withholds the default exactly as omission does, and the page shows no default value, disclosed or withheld: each defaulted row reads "From the declared default" in its Source column; the marker's polarity is unset ⇒ secret, so upgrading a config that predates it widens nothing                                                                                                                                                                                                      | ✅     |
| ADMIN-CONFIG-ENV-REGRESSION-3 | An admin reads the env status end to end on a config mixing all three marker states (absent / `true` / `false`): only the `secret: false` default is disclosed, in the endpoint body AND in the rendered HTML, while `hasDefault` stays truthful for every variable                                                                                                                                                                                                                                                   | ✅     |
| ADMIN-CONFIG-ENV-016          | A variable declared with no `required` key is shown as required on the endpoint and in the Required column of its `/_admin/env` row, and the same config left with that variable unset refuses to boot naming it. The console and the boot check give one answer                                                                                                                                                                                                                                                      | ✅     |
| ADMIN-CONFIG-ENV-017          | Each variable lists in `usedBy` every place the configuration references it as `$env.KEY`, in document order and worded as `sovrium validate` words a reference (a connection prop, an automation action, a webhook header); a declared variable nothing references has an empty `usedBy`                                                                                                                                                                                                                             | ✅     |
| ADMIN-CONFIG-ENV-REGRESSION-4 | The console and the boot check agree that an omitted `required` flag means required                                                                                                                                                                                                                                                                                                                                                                                                                                   | ✅     |
| ADMIN-CONFIG-ENV-018          | A declared empty default (`default: ''`) is reported as no default, on the wire (`hasDefault: false`, `defaultState: 'none'`) and on the page, whose Source column reads "—" rather than "From the declared default"                                                                                                                                                                                                                                                                                                  | ✅     |
| ADMIN-CONFIG-ENV-019          | Every cell of a `/_admin/env` row holds a fact (an empty Used by reads "—"), and none starts with an orphan separator                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-CONFIG-ENV-020          | A required variable this instance resolved no value for is named in `requiredUnset` and in one alert line above the table ("KEY is required and not set"); with every required variable set, `requiredUnset` is empty and no alert shows                                                                                                                                                                                                                                                                              | ✅     |
| ADMIN-CONFIG-ENV-021          | A "Filter by status" select beside the search box starts on its empty choice and reads it ("All statuses", as the requirement select reads "Required and optional") rather than a generic placeholder; it narrows the table to the variables this instance resolved ("Set") or to those it did not ("Not set"), and its empty choice restores every row                                                                                                                                                               | ✅     |
| ADMIN-CONFIG-ENV-022          | A "Filter by requirement" select narrows the table to required or to optional variables, together with the status select and the search box, and the empty choices restore every row                                                                                                                                                                                                                                                                                                                                  | ✅     |
| ADMIN-CONFIG-ENV-023          | The Used by cell counts what uses each variable, by kind in plain nouns (« 2 webhooks », « 1 connection »), never a configuration path, and pressing it shows each place; an unused variable still reads « — »                                                                                                                                                                                                                                                                                                        | ✅     |
| ADMIN-CONFIG-ENV-024          | The Status and Required filters beside the search box are drawn as dashed facets, as every filter of a console toolbar is                                                                                                                                                                                                                                                                                                                                                                                             | ✅     |
| ADMIN-CONFIG-ENV-025          | Pressing a Used by count lists each place in plain words: the thing by its label or its name made readable, the step inside it, then the setting (« New order — tell the carrier → action Send dispatch, URL »), never a configuration path; the read carries those words in `usedByPlaces` beside `usedBy`, with each place's kind, which reads the same in every language and for any count, and the noun its count prints                                                                                          | ✅     |
| ADMIN-CONFIG-ENV-026          | A Used by count is a disclosure: its own box is at least 24px tall on a row that stays 36px, it says whether its places are shown (`aria-expanded`) and names their box (`aria-controls`), and the places stay inside that box, which stays on screen                                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-CONFIG-ENV-027          | The Used by count names each kind in the operator's language, singular for one and plural otherwise, never a configuration key: a variable one sign-in provider uses reads « 1 sign-in provider » (« 1 fournisseur d’identité »), one that two providers use « 2 sign-in providers » (« 2 fournisseurs d’identité »), and the variables of two webhooks and of a connection « 2 webhooks » and « 1 connection » (« 2 webhooks », « 1 connexion »); a kind the console has no word for reads « setting » (« réglage ») | ✅     |

### One answer for `required`

`required` is resolved to `true` when a declaration omits it — in the schema, in the published manual, on this page and in the boot check, which all read the same decoded value (`-016`). An app declares the variables it treats as optional with `required: false`.

### E2E spec ID → file mapping

| Spec ID range                                              | Spec file                        |
| ---------------------------------------------------------- | -------------------------------- |
| ADMIN-CONFIG-ENV-001 .. -013 + -REGRESSION + -REGRESSION-2 | `specs/admin/config/env.spec.ts` |
| ADMIN-CONFIG-ENV-014 .. -015 + -REGRESSION-3 (DEC-083)     | `specs/admin/config/env.spec.ts` |
| ADMIN-CONFIG-ENV-016 .. -017 + -REGRESSION-4               | `specs/admin/config/env.spec.ts` |
| ADMIN-CONFIG-ENV-018 .. -027                               | `specs/admin/config/env.spec.ts` |

### Implementation References

- **API Schema**: `src/domain/models/api/admin/env/env.ts` (`envConfigResponseSchema`, `envVarStatusSchema`, `ENV_VALUE_MASK`)
- **App schema reflected**: `src/domain/models/app/env/index.ts` (`EnvVarSchema`)
- **Resolution order**: `src/application/use-cases/automations/resolve-env-vars.ts` (`buildEnvLookup`) — read `processEnv[key]` directly for is-set; the lookup is lossy for it
- **Redactor (defence in depth)**: `src/application/use-cases/automations/redact-secrets.ts` (`redactSecretsForEnv`)
- **API Shared (audit catalog)**: `src/domain/models/api/admin/audit-log/action-catalog.ts` (`config.env.queried`)
- **Route registration**: `src/presentation/api/admin/overview-routes.ts` (`chainAdminRoutes`)
- **Guard wiring**: `src/presentation/api/compose-api-routes.ts` — `authMiddleware` + `requireAdminTier`, pattern at the `/api/admin/config/version` pair
- **Dashboard surface**: `src/admin/config/pages/env.ts` declares `path: '/env'`; page-level 404-for-non-admin is inherited from the mount (`src/presentation/api/admin/mounted-app-routes.ts`).
- **Developer nav**: `src/domain/models/app/admin/admin-developer-nav.ts` — row contract `{ key, label, href }`, explicitly icon-free. The nav row is covered by `US-ADMIN-CONSOLE-DASHBOARD-DEVELOPER-DOCS`.
- **E2E Spec**: `specs/admin/config/env.spec.ts`

---

## Out of scope

- **Setting, editing, or unsetting a variable.** No write verb, no form (ADR-022 D2: config is code-only).
- **Dumping `process.env`.** Only variables the app declares in `app.env[]` are enumerated — see Scope above.
