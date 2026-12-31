# Trigger Type: Signature

> **Feature Area**: Automations - Signature Trigger
> **Schema**: `src/domain/models/app/automations/trigger/signature.ts`

## US-AUTOMATIONS-TRIGGERS-SIGNATURE-TRIGGER: Signature Trigger

**As a** developer,
**I want to** start an automation when a request of a signing flow is sent, signed, declined, cancelled, completed, sealed or expired,
**so that** the rest of the business process follows the signature without polling the record.

### Overview

`{ type: signature, flow, event }` starts a run with `$trigger.record` and `$trigger.signature.{requestId, event, status, signer, reason}`. `signer` is the signer's name within the flow (for example `manager`), present on `signed` and `declined`; `reason` is present on `declined` and `cancelled` when one was given. The signature part never carries a signer's address, phone, display name, link or code: whatever else the run needs it reads from `$trigger.record`, which holds only what the record already holds. `signed` fires once per signer; `sealed` only when a seal key is configured, just before `completed`.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                               | Status |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-TRIGGER-SIGNATURE-001 | A trigger on `signed` runs once per signer, with the signer's name and the request status in `$trigger.signature`                       | ✅     |
| APP-AUTOMATION-TRIGGER-SIGNATURE-002 | A trigger on `completed` runs once, after the signed document and proof file are written to the record                                  | ✅     |
| APP-AUTOMATION-TRIGGER-SIGNATURE-003 | A trigger on `sent` runs once per request with its id, event and status, and the signature part names no signer address or display name | ✅     |
| APP-AUTOMATION-TRIGGER-SIGNATURE-004 | A trigger on `declined` runs once, with the signer who declined and her reason                                                          | ✅     |
| APP-AUTOMATION-TRIGGER-SIGNATURE-005 | A trigger on `cancelled` runs once, with the reason of the cancel that ended the request; a later cancel fires nothing                  | ✅     |
| APP-AUTOMATION-TRIGGER-SIGNATURE-006 | A trigger on `expired` runs once when the sweep expires the request                                                                     | ✅     |
| APP-AUTOMATION-TRIGGER-SIGNATURE-007 | No run a request starts carries a signing link token, neither in the runs API nor in the stored run                                     | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/trigger/signature.ts`
- **E2E Spec**: `specs/automations/triggers/signature-trigger.spec.ts`
