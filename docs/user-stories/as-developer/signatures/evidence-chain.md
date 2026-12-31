# Signing Flows: The Evidence Chain

> **Feature Area**: Signatures - Evidence
> **Schema**: `src/domain/models/app/signatures/signature.ts`
> **API Routes**: `GET /api/signatures/requests/:requestId/evidence`, `GET /api/signatures/requests/:requestId/export`, `POST /api/signatures/requests/:requestId/erasures`

## US-SIGNATURES-EVIDENCE-CHAIN: Keep a chained evidence log that survives deletion and honours erasure

**As a** developer,
**I want to** every event of a signing request recorded in a chain the engine alone writes, exported as a bundle anyone can check offline,
**so that** an edit of a stored row is detected, deleting the record does not destroy the evidence before `evidence.keep`, and a signer's erasure removes what identifies her while the chain still verifies.

### Overview

Each event commits to the one before it. Personal data appears only as salted commitments. The frozen document, the marks, the signed document and the proof file are kept under evidence keys that no record purge, account purge, bucket file deletion or file step removes; only the retention sweep does, once `evidence.keep` has passed. An erasure deletes the signer's contact details and salts, redacts her signature cell, and appends an `erased` event.

### Acceptance Criteria

| Spec ID                  | Criterion                                                                                                                                                                      | Status |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-SIGNATURES-CHAIN-001 | The export of a completed request verifies offline: every check passes, and the evidence file lists each event in order with no contact detail in clear                        | ✅     |
| APP-SIGNATURES-CHAIN-002 | The store refuses an edit of an event row, and an export whose event was altered fails verification, naming the chain check                                                    | ✅     |
| APP-SIGNATURES-CHAIN-003 | After a signer's erasure her contact details are gone, her signature cell is redacted, an `erased` event is appended, and the export still verifies                            | ✅     |
| APP-SIGNATURES-CHAIN-004 | Deleting the record, or the signer's account, before `evidence.keep` leaves the frozen document, the marks, the signed document and the proof file readable through the export | ✅     |
| APP-SIGNATURES-CHAIN-005 | Deleting an evidence file through the bucket file route is answered 404 and the file is kept                                                                                   | ✅     |

### Implementation References

- **Wire contract**: `src/domain/models/api/signatures/evidence.ts`
- **Wire contract**: `src/domain/models/api/signatures/export.ts`
- **Wire contract**: `src/domain/models/api/signatures/erasures.ts`
- **E2E Spec**: `specs/signatures/evidence-chain.spec.ts`
