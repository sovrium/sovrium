# Webhook Request Validation: Email Values

> **Feature Area**: Automations - Triggers
> **Schema**: `src/domain/models/app/automations/trigger/webhook.ts` (`requestSchema`, `querySchema`)
> **E2E Specs**: `specs/automations/triggers/webhook-request-validation.spec.ts`
> **Decision**: `docs/user-stories/decisions.md` DEC-1740
> **Parent story**: `US-AUTOMATIONS-TRIGGERS-WEBHOOK` (`webhook.md`), which holds `requestSchema` and `querySchema` themselves (`APP-AUTOMATION-TRIGGER-WEBHOOK-012` and `-013`)
> **Status**: `[x]` Complete

## US-AUTOMATIONS-TRIGGERS-WEBHOOK-REQUEST-VALIDATION: An email field accepts addresses, and only addresses

**As a** developer running a public webhook that takes a reader's email address,
**I want to** declare `format: email` on the field and have Sovrium accept exactly what an address can be,
**so that** my automation only ever starts with a real address, and a caller sending something else gets a fast, clear refusal.

### Behavior

1. **What an address is.** A string field declaring `format: email`, in `requestSchema` or in `querySchema`, accepts `local@domain.tld` with no space and a single `@`, at most 254 characters long. That is the same rule as a table's `email` field.
2. **A refusal.** A value that is not an address is answered `400` with `validation_failed` and `<field>: must be a valid email` in `errors`, and starts no run.
3. **Every length.** A very long value is refused as quickly as a short one, anywhere inside the 1 MB body limit.

### Acceptance Criteria

| Spec ID                                               | Criterion                                                                                                                                                                                                                 | Status |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-TRIGGER-WEBHOOK-REQUEST-VALIDATION-001 | A public webhook whose `requestSchema` declares `format: email` refuses a body value longer than an address can be (254 characters) with 400, answers a very long value just as quickly, and still accepts a real address | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-REQUEST-VALIDATION-002 | A public webhook whose `querySchema` declares `format: email` refuses a query value longer than an address can be (254 characters) with 400, while a real address in the query is accepted                                | ✅     |

### Implementation References

- **Check**: `src/presentation/api/automations/webhook-validation.ts`, through the kernel's `isValidEmail` (`src/domain/kernel/sanitize/email-validation.ts`)
- **Parent story**: [`webhook.md`](./webhook.md)
