# Signing Flows: Keep the evidence until its retention ends

> **Feature Area**: Signatures - Retention
> **Schema**: `src/domain/models/app/signatures/signature.ts`

## US-SIGNATURES-EVIDENCE-RETENTION: Keep the evidence until its retention ends

**As a** developer,
**I want to** delete the evidence of a request once `evidence.keep` has passed, and not before,
**so that** evidence is kept exactly as long as declared.

### Overview

`evidence.keep` and `evidence.basis` are required on every flow (see the configuration story). A request's evidence is kept from the moment the request ends (completed, declined, cancelled, or expired at its expiry instant) for `keep`, a year counting 365 days. Once that date has passed, a sweep deletes the request's event log, the contact data of its signers, their codes, the signers and the request itself, in that order, then the request's files: the frozen copy, the marks, the signed document and the proof file. Before then, nothing deletes them: not the deletion of the record, of the account, of a file through a bucket or a file step, nor a table's own retention.

An operator can erase one signer on her request before then. Her contact data and her codes are deleted, her signature cell keeps the statement and the method but loses her name and her mark, and an erasure event is added; the log still verifies. A person with an account finds every signature she gave in her data export, with her own contact data, and an account erasure erases her from every request she signed.

A signature captured inline on a page, outside any flow, keeps no retention of its own: its evidence file states no deletion date, and its evidence goes with its record and with its signer's account.

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                                                                                    | Status |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-SIGNATURES-RETENTION-001 | Once `evidence.keep` has passed, the retention sweep deletes the request's evidence; a request that ended later is kept                                                                                                      | ✅     |
| APP-SIGNATURES-RETENTION-002 | The evidence file states when it will be deleted: the moment the request ended plus `evidence.keep`, a year counting 365 days                                                                                                | ✅     |
| APP-SIGNATURES-RETENTION-003 | The sweep leaves no row of the request in the request, signer, code, contact and log tables, deletes its signed document and proof file, and leaves the record                                                               | ✅     |
| APP-SIGNATURES-RETENTION-004 | Retention counts from the end of the request: an expired request ends at its expiry instant and is kept `keep` from then                                                                                                     | ✅     |
| APP-SIGNATURES-RETENTION-005 | Erasing a signer without an account deletes her codes and contact data, keeps the other signer's, leaves her cell with the statement and method but without her name or mark, and marks only her erased in the evidence file | ✅     |
| APP-SIGNATURES-RETENTION-006 | The erasure door answers 404 to anyone but an admin, and for a signer or a request that does not exist; a second erasure of the same signer answers 200 and adds no event                                                    | ✅     |
| APP-SIGNATURES-RETENTION-007 | A person's data export lists every signature she gave under her account address, with the request, flow, signer, record, method, statement and her contact data, and nothing of another signer                               | ✅     |
| APP-SIGNATURES-RETENTION-008 | An inline signature keeps no retention of its own: its evidence file states no deletion date or basis, and deleting and purging its record deletes its evidence                                                              | ✅     |
| APP-SIGNATURES-RETENTION-009 | An inline signature given from an account is listed in that account's export, and the account's erasure deletes its contact data, records an erasure and removes her name from the cell                                      | ✅     |
| APP-SIGNATURES-RETENTION-010 | A `file` step deleting or moving an evidence file, and a table retention purging the record, leave the request's evidence and signed document in place                                                                       | ✅     |
| APP-SIGNATURES-RETENTION-011 | When a signer deletes her account, her contact data leaves the request's evidence with an erasure event, and the signed document and the export stay                                                                         | ✅     |
| APP-SIGNATURES-RETENTION-012 | No road deletes the mark of an inline signature: an attach that replaces, a record update that replaces, the bucket route (which answers 404) and `file` steps all leave it in place                                         | ✅     |
| APP-SIGNATURES-RETENTION-013 | Erasing a signer tells a page open on the record's table, once, to read it again, by a notice naming neither the record nor the signer, and a second erasure tells it nothing                                                | ✅     |
| APP-SIGNATURES-RETENTION-014 | A signature captured on a record before its table is renamed in the config under the id its author wrote still goes with the record when it is purged under the new name; another record keeps its evidence                  | ✅     |
| APP-SIGNATURES-RETENTION-015 | When a signer who declined deletes her account, the automation run her refusal started loses her reason and every other value; the runs of the other signer and of the request itself stay as they were                      | ✅     |
| APP-SIGNATURES-RETENTION-016 | The mark of an inline signature is downloaded by whoever reads its record and its signature field; anyone else signed in gets the answer of a file the bucket does not hold                                                  | ✅     |
| APP-SIGNATURES-RETENTION-017 | A run someone starts by hand reads the marks its starter may download, and answers `Resource not found` for the others, as for a key nothing holds                                                                           | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/signatures/signature.ts`
- **Wire contract**: `src/domain/models/api/signatures/evidence.ts`
- **Wire contract**: `src/domain/models/api/signatures/erasures.ts`
- **Wire contract**: `src/domain/models/api/auth/account/account.ts`
- **E2E Spec**: `specs/signatures/evidence-retention.spec.ts`
