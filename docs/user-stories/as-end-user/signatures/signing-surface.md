# Signing a Document From a Link

> **Feature Area**: Signatures - Signing page
> **Schema**: `src/domain/models/app/signatures/signature.ts`, `src/domain/models/app/forms/fields/signature.ts`
> **API Routes**: `POST /api/signatures/sign`, `POST /api/signatures/challenge`

## US-SIGNATURES-SIGNING-SURFACE: Sign a document from the link I received

**As a** signer without an account,
**I want to** open the link I received, read the document and the statement, and sign it,
**so that** I can agree to a contract without creating an account, and nothing in the link exposes the request to whoever sees my screen.

### Overview

The link opens the flow's declared signing page without sign-in. Opening it exchanges the token for a signing cookie that lives thirty minutes at most and redirects to an address of the page without the token; the page and its components then read the request as `$signing`, and read no record field the flow does not list. The token is exchanged for a short signing session and removed from the address bar; the page is served with `Referrer-Policy: no-referrer`. The page shows the frozen document and the statement frozen for me. An unknown, expired, used or revoked link shows the same not-found page, and a signing session whose request has ended answers the sign and decline endpoints with the same not-found body a request with no session gets.

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                                                                                                         | Status |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-SIGNATURES-SURFACE-001 | A valid link opens the signing page without sign-in, the address no longer carries the token, and the page is served with `Referrer-Policy: no-referrer`                                                                          | ✅     |
| APP-SIGNATURES-SURFACE-002 | An unknown, an expired, a used and a revoked link each answer 404 with byte-identical bodies                                                                                                                                      | ✅     |
| APP-SIGNATURES-SURFACE-003 | A signing session opened before its request ended answers sign and decline with the same not-found body as no session at all                                                                                                      | ✅     |
| APP-SIGNATURES-SURFACE-004 | The link answers a redirect to an address of the signing page without the token and sets an http-only, same-site, thirty-minute signing cookie; that address without the cookie answers not found                                 | ✅     |
| APP-SIGNATURES-SURFACE-005 | Components of the signing page read `$signing`: the signer's display name, the statement as frozen at send, the request status and the record fields `surface.fields` lists, as they are now                                      | ✅     |
| APP-SIGNATURES-SURFACE-006 | A component bound to a record field `surface.fields` does not list renders nothing on the signing page and its value appears nowhere in it, and the records API answers the signing session as anonymous (401)                    | ✅     |
| APP-SIGNATURES-SURFACE-007 | `$signing.document.url` serves the frozen copy whose fingerprint the request reports, never the uploaded file, and answers not found outside the signing session                                                                  | ✅     |
| APP-SIGNATURES-SURFACE-008 | A `signature-pad` on the signing page signs through the flow as the session's signer: it posts to the sign endpoint, never to the field signing route, and stores the flow's value on the frozen document                         | ✅     |
| APP-SIGNATURES-SURFACE-009 | The signing page is never served as an ordinary page: opened with a token nobody issued, even by a signed-in admin, it answers the not-found page without its components                                                          | ✅     |
| APP-SIGNATURES-SURFACE-010 | An invalid link shows one neutral HTML page in the `link-invalid` state, sent with `Referrer-Policy: no-referrer`, naming no request, flow, signer or reason                                                                      | ✅     |
| APP-SIGNATURES-SURFACE-011 | Once the signer has signed, her signing page reads her status as `signed` and the pad offers nothing to draw in                                                                                                                   | ✅     |
| APP-SIGNATURES-SURFACE-012 | A mark drawn on the signing page, which carries no typed name, is stored under the signer's display name as the request was sent to her, even when the record's name changed since, never under the name of her place in the flow | ✅     |
| APP-SIGNATURES-SURFACE-013 | A hostile display name, title and decline reason are printed as text on the signing page and in every mail, the invitation and an automation's mail alike, and never run                                                          | ✅     |
| APP-SIGNATURES-SURFACE-014 | A signature sent with a mutation id answers which record it wrote: the contract and its id for a signer who may read the contracts, and no table for one who may not                                                              | ✅     |
| APP-SIGNATURES-SURFACE-015 | A button of the signing page that starts an automation runs for the signer in her session, and answers anyone outside it, a signed-in admin included, as an unknown automation                                                    | ✅     |

### Implementation References

- **Wire contract**: `src/domain/models/api/signatures/sign.ts`
- **Wire contract**: `src/domain/models/api/signatures/error.ts`
- **Wire contract**: `src/domain/models/api/signatures/common.ts`
- **E2E Spec**: `specs/signatures/signing-surface.spec.ts`
