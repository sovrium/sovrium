# Signing Flows: Verify signers by one-time code

> **Feature Area**: Signatures - Verification
> **Schema**: `src/domain/models/app/signatures/signature.ts`

## US-SIGNATURES-OTP-VERIFICATION: Verify signers by one-time code

**As a** developer,
**I want to** require a signer without an account to enter a code sent to her address before her signature is accepted,
**so that** a forwarded link alone is not enough to sign.

### Overview

A flow that declares `verify.email` asks every signer for a six-digit code before her signature counts. The code is sent to the address frozen on the request when it was sent, never to one the caller names, and it verifies only the request and the signer it was sent for. It stays valid ten minutes. A new code may be asked a minute after the last, at most three times per signer and request, and one network address receives at most ten codes an hour. Five wrong codes, counted across every new code and every restart, lock that signer's verification for the rest of the request; the sender cancels and sends again. Twenty links that lead nowhere from one address close the link road to that address for an hour, with the same not-found answer every invalid link gets. A request from another site is refused before anything is sent or signed. Codes and link tokens never appear in the server log, in automation runs, in the evidence file or in the export. A server refuses to start when a flow declares `verify` and `SIGNATURE_OTP_SECRET` is not set (see the configuration story).

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                                                                                                    | Status |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-SIGNATURES-OTP-001 | With `verify.email`, a signature sent without a verified code is refused with `VERIFICATION_REQUIRED`, and the fifth wrong code on one challenge locks it with `TOO_MANY_CODE_ATTEMPTS`                      | ✅     |
| APP-SIGNATURES-OTP-002 | A code is sent only to the address frozen on the request: a destination named in the request body is ignored, and the answer shows that address masked                                                       | ✅     |
| APP-SIGNATURES-OTP-003 | The right six-digit code, valid ten minutes, lets the signer sign: her stored signature names `email-otp`, the evidence records `challenge-verified` before `signed`, and the status lists the channel       | ✅     |
| APP-SIGNATURES-OTP-004 | A code older than ten minutes is refused with `CODE_EXPIRED`, also after the server restarts                                                                                                                 | ✅     |
| APP-SIGNATURES-OTP-005 | Five wrong codes for one signer, counted across new codes and a restart, lock her verification for the request: the right code and a new code are refused with `TOO_MANY_CODE_ATTEMPTS`, and nothing is sent | ✅     |
| APP-SIGNATURES-OTP-006 | A new code asked within sixty seconds of the last is refused with `RESEND_TOO_SOON` and no message is sent; the first answer names when a new code may be asked                                              | ✅     |
| APP-SIGNATURES-OTP-007 | A signer receives at most three codes for one request; the fourth is refused with `TOO_MANY_CODES_SENT` and not sent                                                                                         | ✅     |
| APP-SIGNATURES-OTP-008 | One network address receives at most ten codes an hour across every request; the eleventh is refused with `TOO_MANY_CODES_SENT` while another address is served                                              | ✅     |
| APP-SIGNATURES-OTP-009 | A code and its challenge verify only the request they were sent for: used on another request of the same signer, they are refused with `CODE_INVALID`                                                        | ✅     |
| APP-SIGNATURES-OTP-010 | A code request or a signature posted from another site with the signing cookie is refused with 403; no code is sent and nothing is signed                                                                    | ✅     |
| APP-SIGNATURES-OTP-011 | After twenty links that lead nowhere from one address, that address gets the same not-found answer for every link for an hour, a valid one included, while other addresses are served                        | ✅     |
| APP-SIGNATURES-OTP-012 | No code and no link token appears in the server log, in the stored automation runs, in the evidence file or in the export                                                                                    | ✅     |
| APP-SIGNATURES-OTP-013 | A code sent by text message appears in the message and nowhere else: not in the server log, the stored automation runs, the evidence file or the export, and the evidence holds no phone in clear            | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/signatures/signature.ts`
- **Wire contract**: `src/domain/models/api/signatures/challenge.ts`
- **Wire contract**: `src/domain/models/api/signatures/error.ts`
- **E2E Spec**: `specs/signatures/otp-verification.spec.ts`
