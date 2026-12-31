# Action Type: Automation — Call

> **Feature Area**: Automations - Automation Call Action - Call
> **Schema**: `src/domain/models/app/automations/actions/automation/call.ts`

## US-AUTOMATIONS-ACTIONS-AUTOMATION-CALL: Automation Call Action

**As a** developer,
**I want to** configure an automation call action,
**so that** automations can invoke other named automations as sub-workflows with input data mapping.

### Overview

The `call` operator invokes another automation by name. The called automation receives input data via the `inputData` mapping, which supports template variable substitution. This promotes reuse of common workflows and keeps individual automations focused on single responsibilities.

The call action supports two execution modes: **sync** (default) waits for the called automation to complete and captures its return data, while **async** fires the child automation and immediately continues to the next action. Sync mode is ideal for data pipelines where the caller needs the result; async mode enables fan-out patterns where multiple automations run concurrently.

To prevent infinite recursion (e.g., A calls B, B calls A), a configurable `maxDepth` limit (default: 10) is enforced. If the call stack exceeds this depth, the action fails with a clear error.

### Configuration

```yaml
automations:
  # Sync call (default) — waits for result, captures return data
  - name: order-checkout
    trigger:
      type: webhook
    actions:
      - name: processPayment
        type: automation
        operator: call
        props:
          name: payment-processor
          mode: sync
          inputData:
            amount: '{{trigger.data.total}}'
            currency: '{{trigger.data.currency}}'
      - name: sendConfirmation
        type: email
        operator: send
        props:
          to: '{{trigger.data.email}}'
          subject: 'Payment confirmed'
          body: 'Transaction ID: {{steps.processPayment.result.transactionId}}'

  # Async call — fire-and-forget, does not wait
  - name: broadcast-event
    trigger:
      type: record
      table: orders
      events: [create]
    actions:
      - name: notifyWarehouse
        type: automation
        operator: call
        props:
          name: warehouse-fulfillment
          mode: async
          inputData:
            orderId: '{{trigger.data.id}}'
      - name: notifyAnalytics
        type: automation
        operator: call
        props:
          name: analytics-tracker
          mode: async
          inputData:
            event: order_created
            orderId: '{{trigger.data.id}}'

  # Called automation with automation-call trigger and return action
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

  # Recursion depth override
  - name: recursive-tree-walker
    trigger:
      type: automation-call
    actions:
      - name: processNode
        type: code
        operator: run
        props:
          code: |
            // Process current node
      - name: processChildren
        type: automation
        operator: call
        props:
          name: recursive-tree-walker
          maxDepth: 5
          inputData:
            nodeId: '{{steps.processNode.result.childId}}'
```

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                                                                                     | Status |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-AUTOMATION-CALL-001 | Automation call action invokes another named automation with inputData mapping                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-AUTOMATION-CALL-002 | Automation call action validates that referenced automation name exists                                                                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-AUTOMATION-CALL-003 | Sync call captures child automation's return data as `steps.{name}.result` for use in subsequent actions                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-AUTOMATION-CALL-004 | Recursion depth limit (default: 10) prevents infinite loops; exceeding depth fails with descriptive error                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-AUTOMATION-CALL-005 | Execution mode supports `sync` (default, waits for result) and `async` (fire-and-forget)                                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-AUTOMATION-CALL-006 | A call inside a `loop` runs the called automation once per item, each with its own input                                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-AUTOMATION-CALL-007 | A call inside a `path` branch runs the called automation, and only on the branch that matched                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-AUTOMATION-CALL-008 | A call inside a `loop` that would re-enter its own automation is refused as a circular reference                                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-AUTOMATION-CALL-009 | A call inside a `path` branch is held to its `maxDepth`, and the automation past the limit never runs                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-AUTOMATION-CALL-010 | An asynchronous call marked `continueOnError` inside a path of a manually started automation starts the called automation                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-AUTOMATION-CALL-011 | A synchronous call that fails inside a path, marked `continueOnError`, lets the path and the run go on, and the run ends `completed-with-errors`                                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-AUTOMATION-CALL-012 | A synchronous call whose called automation uses up its retries (ends `exhausted`) fails the call step and the calling run, and the step after the call does not run                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-AUTOMATION-CALL-013 | A synchronous call whose called automation uses up its retries, marked `continueOnError`, is recorded failed and the run goes on to end `completed-with-errors`                                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-AUTOMATION-CALL-014 | An automation called from a run someone started by hand reads and writes as that person: its filters reach only the records she may read, and a record she may not read fails as one that does not exist. One called from a run nobody started still acts as the system                       | ✅     |
| APP-AUTOMATION-ACTION-AUTOMATION-CALL-015 | The person who started a run by hand reads the run it called only as any other reader would: a member gets `404`, exactly as for a run that does not exist, and finds no row of it in her run list, while her own run keeps what the call handed back and an admin reads the called run whole | ✅     |
| APP-AUTOMATION-ACTION-AUTOMATION-CALL-016 | A code step that calls `context.actions.automation.call({ name, inputData, mode: 'async' })` once per item starts one run per item, each with its own input; each of those runs names the calling run as `parentRunId`, and the calling run lists them in `childRunIds`                       | ✅     |
| APP-AUTOMATION-ACTION-AUTOMATION-CALL-017 | A call from a code step is held to the rules of the step: it rejects as a circular reference when it would re-enter an automation already running in the chain, and past its `maxDepth` before the called automation starts                                                                   | ✅     |

### A call nested in a loop or a path (DEC-374, `-006` … `-009`)

A call placed among a `loop`'s or a `path` branch's actions runs as a top-level one does, held to the same cycle guard and the same `maxDepth`.

### A tolerated call inside a path (`-010`, `-011`)

An asynchronous call inside a path starts the called automation (`-010`). A call that fails inside a path and is marked `continueOnError` is recorded failed, the rest of the path runs, and the run ends `completed-with-errors` (`-011`, DEC-400).

### A sync call fails on every failed ending of the called automation (`-012`, `-013`)

A synchronous call fails when the called automation fails, exhausts its retries, times out or is cancelled, exactly as for a plain failure — the calling run fails unless the call step is marked `continueOnError` (DEC-451).

### A call from a run started by hand acts as its starter (`-014`)

The starter's rules follow the chain (DEC-650 point 4). An automation called — at any depth, sync or async — from a run started by hand resolves its filters, reads and writes as that person; a chain that began with a run nobody started stays the system's.

### One run per item, from a loop or from code (`-016`, `-017`)

To run an automation once per item of a list, put the call among a `loop`'s actions with `mode: async`: each item starts its own run, with its own input, its own status in the run history and its own replay, and the loop does not wait. A code step that holds the list does the same with `context.actions.automation.call({ name, inputData, mode })`, which takes the props of the step and is held to its rules (`-017` pins that a call from code meets the cycle and depth guards).

The run history says which run started which (`-016`). A called run's detail names its caller as `parentRunId`; the caller's detail lists the runs it started as `childRunIds`, only those the reader may read.

A call to an automation that declares no `automation-call` trigger is accepted, by the step, by the call from code and by `sovrium validate`; the called automation runs from its first trigger (DEC-1309 ruling 5). The trigger is recommended rather than required: it declares the input the callee takes (`inputSchema`, read as `{{trigger.input}}`) and is where `automation:return` answers.

### Competitive Analysis

| Platform       | Feature              | Implementation                                  | Sovrium Approach                           |
| -------------- | -------------------- | ----------------------------------------------- | ------------------------------------------ |
| Zapier         | Sub-Zaps             | Separate trigger + return steps, sync only      | Unified config with sync/async modes       |
| n8n            | Execute Sub-workflow | Sync with return data, separate mode for each   | Same pattern, simpler YAML config          |
| Power Automate | Child Flows          | Sync with response action, depth limit enforced | Similar depth protection, configurable max |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/automation/call.ts`
- **Related trigger**: [../../triggers/automation-call.md](../../triggers/automation-call.md) — Trigger for callable automations
- **Related action**: [return.md](return.md) — Return data from called automation
