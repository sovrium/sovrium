# Signature Action: Send and Cancel

> **Feature Area**: Automations - Signature Action
> **Schema**: `src/domain/models/app/automations/actions/signature/index.ts`

## US-AUTOMATIONS-ACTIONS-SIGNATURE-SEND-AND-CANCEL: Send and cancel a signing request from a workflow

**As a** developer,
**I want to** start a declared signing flow for a record, and cancel it, from an automation step,
**so that** a contract goes out for signature when its record reaches the right state, and is withdrawn when it no longer applies.

### Overview

`{ type: signature, operator: send, props: { flow, recordId? } }` starts a request for one record, the record that started the run by default, and outputs `{ requestId, status }` and nothing else: no signer name, address or link, so the output is shown to anyone who may read the run. A send that cannot start fails with `{ error: { code, message } }` in its output (the codes are listed in the request lifecycle story). `{ type: signature, operator: cancel, props: { flow, recordId?, reason? } }` cancels the open request of that record and outputs `{ cancelled: true, requestId, status }`; a record with no open request is a no-op that outputs `{ cancelled: false }`. Signing and declining are never steps: only the signer does them.

```yaml
automations:
  - name: send-contract
    trigger: { type: record, table: contracts, events: [create] }
    actions:
      - name: send
        type: signature
        operator: send
        props: { flow: employment_contract }
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                               | Status |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-SIGNATURE-001 | A `signature/send` step on a record trigger starts a request for the triggering record and outputs its id and status `sent`                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-SIGNATURE-002 | A `signature/cancel` step ends the open request of the record `cancelled` with its reason; on a record with none it succeeds and changes nothing                                                                        | ✅     |
| APP-AUTOMATION-ACTION-SIGNATURE-003 | A `signature/send` that cannot start fails with a code and a message a later step reads after `continueOnError`: `request-open` for a record already out for signature, `document-missing` for one without its document | ✅     |
| APP-AUTOMATION-ACTION-SIGNATURE-004 | The output of a `signature/send` holds only the request id and status, so a member reads the output of a send she started, and no run carries a signing link                                                            | ✅     |
| APP-AUTOMATION-ACTION-SIGNATURE-005 | A `signature/cancel` step outputs `cancelled: true` with the request id and status when it ended a request, and `cancelled: false` otherwise; a completed request stays completed                                       | ✅     |
| APP-AUTOMATION-ACTION-SIGNATURE-006 | On a run started by received mail, a contract whose signer the chain wrote is never sent, also when a parent run wrote it and handed it to a called automation, while a contract the app already held is sent           | ✅     |
| APP-AUTOMATION-ACTION-SIGNATURE-007 | A record automation fired by a run started by received mail never sends a contract an earlier step of that run rewrote with a signer from the message                                                                   | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/signature/send.ts`
- **Schema**: `src/domain/models/app/automations/actions/signature/cancel.ts`
- **E2E Spec**: `specs/automations/actions/signature/send-and-cancel.spec.ts`
