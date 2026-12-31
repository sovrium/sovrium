# Signing Flows: Seal the signed document and timestamp the log

> **Feature Area**: Signatures - Seal and timestamp
> **Schema**: `src/domain/models/app/signatures/signature.ts`
> **API Routes**: `GET /api/signatures/deliveries/:token/:file`

## US-SIGNATURES-SEAL-AND-TIMESTAMP: Seal the signed document and timestamp the log

**As a** developer,
**I want to** seal the signed document with the organisation's key and timestamp the end of the event log when the operator configures them,
**so that** a reader can check that the document left the server unchanged, and the log is anchored outside it.

### Overview

With `SIGNATURE_SEAL_KEY` and its chain, the signed document and the proof file carry the organisation's seal; with `SIGNATURE_TSA_URL`, the end of the log is timestamped by an outside authority. Each signer then receives her own link to the completed documents. Criteria 004 to 007 run against a throwaway seal and the timestamp double.

### Acceptance Criteria

| Spec ID                 | Criterion                                                                                                                                                                                                                          | Status |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-SIGNATURES-SEAL-001 | With `SIGNATURE_SEAL_KEY` and its chain set, the signed document carries one organisation seal that verifies over the whole file; without them the request completes unsealed and the proof file says so                           | ✅     |
| APP-SIGNATURES-SEAL-002 | With a timestamp authority that cannot be reached, a fully signed request stays `sealing`, no `completed` event is recorded, and the sweep retries it                                                                              | ✅     |
| APP-SIGNATURES-SEAL-003 | The signed document begins with the exact bytes of the frozen copy, followed by one update, so the fingerprint every signer signed covers all she was shown                                                                        | ✅     |
| APP-SIGNATURES-SEAL-004 | With a seal key and a timestamp authority, the request completes with its status saying sealed and timestamped, and `sovrium signature verify` given the seal's and the authority's certificates passes the seal and the timestamp | ✅     |
| APP-SIGNATURES-SEAL-005 | Given neither certificate, `sovrium signature verify` reports the seal and the timestamp `untrusted`, and the export stays valid                                                                                                   | ✅     |
| APP-SIGNATURES-SEAL-006 | Each signer is mailed a link of her own that, with no session, serves the signed document and the proof file byte for byte as the export holds them                                                                                | ✅     |
| APP-SIGNATURES-SEAL-007 | A delivery link past its seven days answers 404 with the same body as a link nobody issued, and nothing is mailed again                                                                                                            | ✅     |
| APP-SIGNATURES-SEAL-008 | Once she has signed, a signer's signing link opens neither the signing page nor a delivered file, a delivery token altered by one character is not found, and each signer's own delivery link serves her copy                      | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/signatures/signature.ts`
- **E2E Spec**: `specs/signatures/seal-and-timestamp.spec.ts`
