# Action Type: Automation — Return

> **Feature Area**: Automations - Automation Call Action - Return
> **Schema**: `src/domain/models/app/automations/actions/automation/return.ts`

## US-AUTOMATIONS-ACTIONS-AUTOMATION-RETURN: Automation Return Action

**As a** developer,
**I want to** configure a return action that sends output data back to a calling automation,
**so that** callable sub-workflows can produce results that the parent workflow can use in subsequent actions.

### Overview

The `return` operator sends data back to the calling automation when a sub-workflow completes. The returned data becomes available in the parent automation as `{{steps.{callStepName}.result.*}}`. This enables data pipelines where parent automations orchestrate sub-workflows and combine their results.

The return action is the counterpart to the `call` action — while `call` sends data _into_ a sub-workflow, `return` sends data _back out_. Together with the `automation-call` trigger, they form a complete sub-workflow system.

**Constraints**:

- The return action only works in automations with an `automation-call` trigger. Using it with other trigger types produces a validation warning (the data has nowhere to go).
- A return action should be the last action in the automation (or the last in a conditional branch). Any actions after a return are still executed, but their results are not included in the return data.
- If an automation with an `automation-call` trigger has no return action, a sync caller receives an empty result object `{}`.

### Configuration

```yaml
automations:
  # Callable automation that returns computed data
  - name: payment-processor
    trigger:
      type: automation-call
      inputSchema:
        type: object
        properties:
          amount:
            type: number
          currency:
            type: string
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
            status: '{{steps.chargeCard.body.status}}'
            processedAt: '{{now}}'

  # Caller receives the returned data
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
      - name: logTransaction
        type: record
        operator: create
        props:
          table: transactions
          data:
            transactionId: '{{steps.processPayment.result.transactionId}}'
            status: '{{steps.processPayment.result.status}}'

  # Return in conditional branches
  - name: classify-and-route
    trigger:
      type: automation-call
    actions:
      - name: classify
        type: ai
        operator: classify
        props:
          prompt: 'Classify this message: {{trigger.input.message}}'
          categories: [support, billing, sales]
      - name: route
        type: path
        operator: branch
        props:
          paths:
            - name: support
              condition: '{{steps.classify.category}} == support'
              actions:
                - name: returnSupport
                  type: automation
                  operator: return
                  props:
                    data:
                      team: support
                      priority: '{{steps.classify.confidence}}'
            - name: billing
              condition: '{{steps.classify.category}} == billing'
              actions:
                - name: returnBilling
                  type: automation
                  operator: return
                  props:
                    data:
                      team: billing
                      priority: '{{steps.classify.confidence}}'
```

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                | Status |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-AUTOMATION-RETURN-001 | Return action sends data back to calling automation, accessible as `steps.{name}.result`                 | ✅     |
| APP-AUTOMATION-ACTION-AUTOMATION-RETURN-002 | Return action only effective in automations with `automation-call` trigger; warns on other trigger types | ✅     |
| APP-AUTOMATION-ACTION-AUTOMATION-RETURN-003 | If no return action exists, sync caller receives empty result object `{}`                                | ✅     |
| APP-AUTOMATION-ACTION-AUTOMATION-RETURN-004 | Return action supports template variables in data props                                                  | ✅     |

### Competitive Analysis

| Platform       | Feature                 | Implementation                                | Sovrium Approach                                    |
| -------------- | ----------------------- | --------------------------------------------- | --------------------------------------------------- |
| Zapier         | Return from Sub-Zap     | Dedicated step, maps output fields in UI      | YAML `data` prop with template variables            |
| n8n            | Sub-workflow output     | Last node's output auto-returned to parent    | Explicit return action for clarity and control      |
| Power Automate | Respond to a Child Flow | Response action with HTTP-style status + body | Simpler data-only return (no HTTP semantics needed) |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/automation/return.ts`
- **Related trigger**: [../../triggers/automation-call.md](../../triggers/automation-call.md) — Trigger for callable automations
- **Related action (caller)**: [call.md](call.md) — Call action that invokes sub-workflows
