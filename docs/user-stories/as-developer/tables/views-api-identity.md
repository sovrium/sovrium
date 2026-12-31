# View API Identity

> **Feature Area**: Tables — reading one view by the id it was declared with
> **Schema**: `src/domain/models/app/tables/views/`, `src/domain/models/api/tables/tables.ts` (the view definition a read answers)
> **API Routes**: `GET /api/tables/:tableId/views/:viewId`
> **E2E Specs**: `specs/tables/views-api-identity.spec.ts`
> **Follows**: `US-TABLES-VIEWS-API-ACCESS` in [`views.md`](views.md)

---

## US-TABLES-VIEWS-API-IDENTITY: Read a view by the id it was declared with

**As a** developer,
**I want to** read a view on its own by the id I declared for it, whether that id is a number or a word,
**so that** the single-view read agrees with the view list and a client can follow the id the list gave it.

### One id on every read

A view's `id` may be a number or a string. The view list (`GET /api/tables/:t/views`), the view read on its own (`GET /api/tables/:t/views/2`) and the view's records all take and answer the id as it was declared.

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                        | Status |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-TABLES-VIEWS-GET-014                 | A view declared with a numeric `id` is read on its own by that number and answers 200 with the id as declared, as the view list already gives it | ✅     |
| API-TABLES-VIEWS-API-IDENTITY-REGRESSION | A developer reads a numeric view and a text view on their own                                                                                    | ✅     |

### Implementation References

- **E2E Spec**: `specs/tables/views-api-identity.spec.ts`
- **Schema**: `src/domain/models/api/tables/tables.ts` — the single-view response's `id` takes a number or a string, as the view list's does
