# Signatures — Read the Requests and Their Evidence

> **Feature Area**: Native Admin Dashboard — Signatures
> **Schemas**: `src/domain/models/api/admin/signatures/signatures.ts`, `src/domain/models/api/signatures/requests.ts`, `src/domain/models/api/signatures/evidence.ts`

## US-ADMIN-CONSOLE-DASHBOARD-SIGNATURES: Read signing requests and their evidence, never edit them

**As a** business admin,
**I want to** see every signing request of the app with its status and signers, and download its evidence,
**so that** I can answer "who signed what, when" without being able to change any of it.

### Overview

The console lists requests read-only, one row per request, and opens each one on a page of its own: its signers, its evidence log in order, and a link that downloads its evidence. The list is read from `GET /api/admin/signatures`, which answers an administrator only; anyone else gets not found. It holds the same requests the page of one request opens for the reader: a request on a table her role may not read, or whose record she cannot open, is not listed, nor are its signers' names. The page of one request reads the routes that already serve a request, its evidence and its export. The evidence tables never appear in the console's table browser, and no console action edits or deletes a request or an evidence row.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                                                                                    | Status |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DASHBOARD-SIGNATURES-001 | The signatures page lists each request with its flow, record, status and signers' statuses, and offers no edit or delete action                                                                                                                                                              | ✅     |
| ADMIN-DASHBOARD-SIGNATURES-002 | The evidence tables are absent from the console's table list, and opening one by address answers not found                                                                                                                                                                                   | ✅     |
| ADMIN-DASHBOARD-SIGNATURES-003 | No console read and no admin tool (the tables overview, the search, the signatures page) names an evidence table or carries a code digest, a link token digest or a salt                                                                                                                     | ✅     |
| ADMIN-DASHBOARD-SIGNATURES-004 | A request opened from the list shows its signers, its evidence log in order starting with the sending of the request, and a link that downloads its evidence; nothing on it edits, withdraws or erases the request; and the list answers not found to anyone but an administrator            | ✅     |
| ADMIN-DASHBOARD-SIGNATURES-005 | The list shows each console reader only the requests whose table her role may read and whose record she can open, so every row it shows opens; a request whose record or table is gone leaves the list                                                                                       | ✅     |
| ADMIN-DASHBOARD-SIGNATURES-006 | On a table whose fields her own role reads none of, a console reader is listed, and opens, the requests on the records a grant opens to her and on no other record, exactly as her records list returns them                                                                                 | ✅     |
| ADMIN-DASHBOARD-SIGNATURES-007 | On a table her own role may not open but a grant gives her a role that may, a console reader is listed, and opens, the requests on the records that grant opens to her, exactly as her records list returns them                                                                             | ✅     |
| ADMIN-DASHBOARD-SIGNATURES-008 | A request's evidence (`…/evidence`) and its evidence download (`…/export`) answer a console reader exactly when the request's own page opens for her, and answer `404` otherwise, as a request that does not exist; an administrator reads both for every request                            | ✅     |
| ADMIN-DASHBOARD-SIGNATURES-009 | An editor who is not an administrator can erase a signer only on a request whose page she may open: on any other request, including one whose record was deleted, she is answered as for a request that does not exist and nothing is erased, while an administrator erases on every request | ✅     |
| ADMIN-DASHBOARD-SIGNATURES-010 | When the requests cannot be read, the page says `Signing requests couldn’t load.`, never that there are none and never a count, and Retry draws them; a sort that fails says so and leaves the rows and the header as they were                                                              | ✅     |

### The requests a reader opens are the records her list returns (`-006`, `-007`)

Both doors (DEC-1453 point 3), the list and the page of one request, open a request exactly when her records list of its table returns its record: on a table whose fields her own role reads none of, the requests of the records a grant opens to her and no other (`-006`), and on a table only a grant's role may open, the requests of the records that grant opens (`-007`).

### Erasing a signer follows the request's page (`-009`)

To an editor who is not an administrator (DEC-1512 point 2), the erasure door (`POST /api/signatures/requests/{requestId}/erasures`) answers exactly when the request's page does, and otherwise as for a request that does not exist, erasing nothing. An administrator erases on every request, those whose record was deleted included, so the duty to erase a signer stays possible once the record is gone.

### Implementation References

- **Wire contracts**: `src/domain/models/api/admin/signatures/signatures.ts` (the list), `src/domain/models/api/signatures/requests.ts` (one request), `src/domain/models/api/signatures/evidence.ts` (its evidence log)
- **E2E Spec**: `specs/admin/console/dashboard/signatures.spec.ts`
