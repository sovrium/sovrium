# Record Share Requests

> **Feature Area**: Tables — Permissions (run-time sharing of one record)
> **Schema**: `src/domain/models/api/tables/shares.ts` (`createRecordShareRequestSchema`)
> **API Routes**: `POST /api/tables/:tableId/records/:recordId/shares`
> **E2E Specs**: `specs/tables/permissions/record-share-requests.spec.ts`
> **Decision**: DEC-2107 in `docs/user-stories/decisions.md`

---

## US-TABLES-PERMISSIONS-RECORD-SHARE-REQUESTS: Have a share request read whole, or refused

**As a** person sharing a record from a page or a script of my own,
**I want to** be told when the server does not know a name I sent,
**so that** the share I make ends when I said it would.

What a share gives, to whom and until when is `record-sharing.md`. This story holds what the request may say.

### Behaviour

- The request knows `email`, `group`, `level`, `expiresAt`, `notify` and `page`. Any other name answers 400 `VALIDATION_ERROR`, and the message says which.
- A refused request neither makes a share nor changes the one its recipient already holds.
- A request without `expiresAt`, for a recipient who holds a share, still takes its end date away: sharing again sets the level and the end together (`APP-TABLES-SHARE-008`).
- The Share dialog sends none but the known names.
- A level above what the sharer holds is refused (DEC-2251). On a table without row rules she holds what her account's own role or a group gives her; a role she holds on one record of another table raises none.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                    | Status |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-SHARE-050                 | A share asked for with a name the route does not know (`expireAt`, `expires_at`, `fields`) is refused with 400 saying which name and nothing is shared, while the names it has are all taken | ✅     |
| APP-TABLES-SHARE-051                 | Sharing again with a name the route does not know is refused with 400, and the share the person holds keeps its level and its end date                                                       | ✅     |
| APP-TABLES-SHARE-052                 | On a table without row rules a person shares at the level her account's own role or a group gives her; a role she holds on one record of another table raises none (SQLite and PostgreSQL)   | ✅     |
| APP-TABLES-SHARE-REQUESTS-REGRESSION | A person shares a record by the names the route has, and a request holding any other changes nothing                                                                                         | ✅     |

### Implementation References

- **Wire contract**: `src/domain/models/api/tables/shares.ts`
- **Handler**: `src/presentation/api/tables/record-share-handlers.ts`
- **E2E Spec**: `specs/tables/permissions/record-share-requests.spec.ts`
