# Trigger Type: Automation Call

> **Feature Area**: Automations - Automation Call Trigger
> **Schema**: `src/domain/models/app/automations/trigger/automation-call.ts`

## US-AUTOMATIONS-TRIGGERS-AUTOMATION-CALL: Automation Call Trigger

**As a** developer,
**I want to** configure an automation-call trigger that makes an automation callable by other automations,
**so that** I can build reusable sub-workflows with typed input contracts.

### Overview

The `automation-call` trigger marks an automation as a callable sub-workflow. When another automation uses a `call` action targeting this automation's name, the trigger fires and provides the caller's input data to downstream actions.

The trigger supports an optional `inputSchema` (JSON Schema) that defines the expected input contract. When provided, the calling automation's `inputData` is validated against this schema at runtime — invalid payloads cause the call to fail immediately with a validation error, preventing silent data corruption.

This is analogous to Zapier's "Sub-Zap trigger" and n8n's "Execute Sub-workflow trigger".

### Configuration

```yaml
automations:
  # Callable automation with typed input contract
  - name: payment-processor
    trigger:
      type: automation-call
      inputSchema:
        type: object
        properties:
          amount:
            type: number
            minimum: 0
          currency:
            type: string
            enum: [USD, EUR, GBP]
        required: [amount, currency]
    actions:
      - name: chargeCard
        type: http
        operator: request
        props:
          url: https://payments.example.com/charge
          method: POST
          body:
            amount: '{{trigger.input.amount}}'
            currency: '{{trigger.input.currency}}'
      - name: returnResult
        type: automation
        operator: return
        props:
          data:
            transactionId: '{{steps.chargeCard.body.id}}'

  # Minimal callable automation (no input schema — accepts any data)
  - name: send-notification
    trigger:
      type: automation-call
    actions:
      - name: notify
        type: email
        operator: send
        props:
          to: '{{trigger.input.recipient}}'
          subject: '{{trigger.input.subject}}'
          body: '{{trigger.input.body}}'

  # Caller automation
  - name: order-checkout
    trigger:
      type: webhook
    actions:
      - name: processPayment
        type: automation
        operator: call
        props:
          name: payment-processor
          inputData:
            amount: '{{trigger.data.total}}'
            currency: '{{trigger.data.currency}}'
```

### Trigger Data Context

When fired, the automation-call trigger provides the following data to downstream actions:

| Property         | Type   | Description                                                       |
| ---------------- | ------ | ----------------------------------------------------------------- |
| `trigger.input`  | object | Input data passed by the calling automation's `inputData` mapping |
| `trigger.caller` | string | Name of the calling automation (for logging/debugging)            |
| `trigger.depth`  | number | Current call depth (1 = direct call, 2+ = nested)                 |

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                          | Status |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-TRIGGER-AUTOMATION-CALL-001 | Automation-call trigger makes an automation callable by other automations via the call action      | ✅     |
| APP-AUTOMATION-TRIGGER-AUTOMATION-CALL-002 | Automation-call trigger with inputSchema validates caller's inputData and rejects invalid payloads | ✅     |
| APP-AUTOMATION-TRIGGER-AUTOMATION-CALL-003 | Automation-call trigger without inputSchema accepts any inputData object                           | ✅     |
| APP-AUTOMATION-TRIGGER-AUTOMATION-CALL-004 | Automation-call trigger provides caller name and call depth in trigger context                     | ✅     |

### Competitive Analysis

| Platform       | Feature                 | Implementation                                   | Sovrium Approach                                |
| -------------- | ----------------------- | ------------------------------------------------ | ----------------------------------------------- |
| Zapier         | Sub-Zap trigger         | Defines input fields in UI, generates input form | JSON Schema for typed input contract            |
| n8n            | Execute Sub-workflow    | Accepts any input, no schema validation          | Optional inputSchema for contract enforcement   |
| Power Automate | Child Flow HTTP trigger | Requires HTTP request trigger with JSON schema   | Dedicated trigger type, cleaner than HTTP-based |

### Implementation References

- **Schema**: `src/domain/models/app/automations/trigger/automation-call.ts`
- **Index**: `src/domain/models/app/automations/trigger/index.ts`
- **Related action (caller)**: [../actions/automation/call.md](../actions/automation/call.md) — Call action that invokes this trigger
- **Related action (return)**: [../actions/automation/return.md](../actions/automation/return.md) — Return data to the caller
