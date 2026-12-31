# Signing Flows: Remind signers and send codes by text message

> **Feature Area**: Signatures - Reminders and text messages
> **Schema**: `src/domain/models/app/signatures/signature.ts`

## US-SIGNATURES-REMINDERS-AND-SMS: Remind signers and send codes by text message

**As a** developer,
**I want to** remind a signer who has not signed and send her code by text message through a declared connection,
**so that** requests do not stall, and a code can reach a signer by phone.

### Overview

A flow declaring `reminders` mails a signer who has not signed, each time with a new link that ends the earlier ones. A flow declaring `verify.sms` texts her codes through a declared connection, after her email code when the flow asks for both. The text-message criteria run against an SMS double that mimics the provider, so no spec reaches a real carrier.

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                                                                                                 | Status |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-SIGNATURES-REMINDERS-001 | With `reminders`, a signer whose turn has come and who has not signed is reminded every `every`, at most `max` times, and never after the request ends                                                                                    | ✅     |
| APP-SIGNATURES-REMINDERS-002 | A cancelled request sends no reminder, however long its signer has waited                                                                                                                                                                 | ✅     |
| APP-SIGNATURES-REMINDERS-003 | A text-message code goes to the phone frozen when the request was sent, from `verify.sms.from`, shown masked; a later edit of the record redirects nothing, and the signature made with it records `sms-otp`                              | ✅     |
| APP-SIGNATURES-REMINDERS-004 | When the provider refuses or cannot take the message, the code request answers `SMS_UNAVAILABLE` (503), nothing is texted, no code event enters the evidence and the request stays open; asked again after the cooldown, the code is sent | ✅     |
| APP-SIGNATURES-REMINDERS-005 | In a flow verifying by email and text message, a text-message code asked before the email code is answered is refused with `VERIFICATION_REQUIRED` and nothing is texted; carrying the answered email code, it is sent                    | ✅     |
| APP-SIGNATURES-REMINDERS-006 | A flow verifying by text message refuses to send a contract whose signer has no phone, with `signer-contact-missing`, and mails or texts nobody                                                                                           | ✅     |
| APP-SIGNATURES-REMINDERS-007 | A reminder carries a new link that opens the signing page, the earlier link answers not found, and the evidence records one `reminded` event numbered 1                                                                                   | ✅     |
| APP-SIGNATURES-REMINDERS-008 | No reminder goes to a signer whose turn has not come in a sequential flow, and none to anyone once the request has expired                                                                                                                | ✅     |
| APP-SIGNATURES-REMINDERS-009 | A text-message code the provider could not deliver does not count toward the signer's three codes: after three failures, a fourth ask is sent once the provider recovers                                                                  | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/signatures/signature.ts`
- **E2E Spec**: `specs/signatures/reminders-and-sms.spec.ts`
