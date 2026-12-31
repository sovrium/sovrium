# Glossary Catalog API

> **Feature Area**: Admin - Glossary register (`GET /api/admin/glossary`)
> **Schema**: `src/domain/models/app/glossary/` (the config surface), `src/domain/models/api/admin/glossary/` (the wire contract)
> **E2E Specs**: `specs/admin/glossary/catalog.spec.ts`
> **Decisions**: DEC-1954 in [decisions.md](../../../decisions.md); the read follows the decisions register's introspection authorisation (ADR-022 A6)
> **Console half**: [`console/dashboard/glossary-register.md`](../console/dashboard/glossary-register.md)

---

## Overview

An app's glossary holds the owner's words ("customers, never clients") and the rules the business
states in passing. Every assistant that edits the app reads it, so it shapes every change the
owner asks for. The person who operates the app, often the same person, needs to see what the
assistant has been taught, without opening the configuration.

`GET /api/admin/glossary` is the one read that projects the glossary. Nothing edits a word here:
the glossary is configuration, changed by the owner or the owner's assistant (the `remember`
operation), never from the console.

---

## US-ADMIN-GLOSSARY-CATALOG: See the words and rules my app's assistant writes in

**As a** business owner operating my app,
**I want to** read every word and rule my app's glossary holds, with what each one stands for,
**so that** I can check what my assistant has been taught and spot a word that is wrong.

**Status**: `[~]` Partial — the rule-entry criterion is open

### The read

Each entry comes back in the order the glossary declares it, flat, so a console column binds one
field: `kind` (`term` or `rule`), `text` (the word or the rule's sentence), `meaning` when the
entry says, `standsFor` (what it points at, in the app's own labels: `Clients`,
`Invoices › Due date`, a role or a page, resolved by the server and absent when the entry points
at nothing), and `avoid` (always an array). Beside the list, three flat counts: `total`, `terms`,
`rules`. An app with no glossary answers 200 with an empty list and zero counts. A member or a
visitor gets 404, the same answer as a path that does not exist.

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                        | Status |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-GLOSSARY-CATALOG-001        | GIVEN an app whose glossary holds five words, WHEN an admin reads the glossary, THEN every word comes back in declared order, each saying what it stands for in the app's labels | ✅     |
| ADMIN-GLOSSARY-CATALOG-002        | The response carries flat `total`, `terms` and `rules` counts that describe the list                                                                                             | ✅     |
| ADMIN-GLOSSARY-CATALOG-003        | An app declaring no glossary answers 200 with an empty list and zero counts                                                                                                      | ✅     |
| ADMIN-GLOSSARY-CATALOG-004        | A member and a visitor both get 404 from the path, after the admin got 200 from it                                                                                               | ✅     |
| ADMIN-GLOSSARY-CATALOG-REGRESSION | The glossary read with its counts, refused to a non-admin, and an empty glossary, in one run                                                                                     | ✅     |
| —                                 | A rule entry comes back with `kind: rule` and the label of what it is about (its spec is written once rule entries exist in the glossary, with `remember`)                       | [ ]    |

### Implementation References

- Wire contract: `src/domain/models/api/admin/glossary/catalog.ts`.
- The glossary schema: `src/domain/models/app/glossary/glossary.ts`.
- The read follows the pattern of the decisions register's route and its handler.
