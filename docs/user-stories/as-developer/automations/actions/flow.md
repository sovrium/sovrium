# Action Types: Flow Control Actions

> **Feature Area**: Automations - Workflow Execution Control
> **Schema**: `src/domain/models/app/automations/actions/flow/index.ts`

---

## US-AUTOMATIONS-ACTIONS-FLOW: Stop Workflow

**As a** developer,
**I want to** configure a flow stop action,
**so that** automations can explicitly halt execution with a custom message and status, useful for validation gates and early exits.

### Configuration

```yaml
automations:
  - name: process-payment
    trigger:
      type: webhook
    actions:
      - name: validateAmount
        type: filter
        operator: continue
        props:
          condition:
            logic: and
            conditions:
              - field: '{{trigger.data.amount}}'
                operator: greaterThan
                value: '0'
      - name: checkDailyLimit
        type: storage
        operator: get
        props:
          key: daily-payment-total
      - name: stopIfOverLimit
        type: flow
        operator: stop
        props:
          message: 'Daily payment limit exceeded ({{steps.checkDailyLimit.value}}/10000)'
          status: error
          output:
            reason: daily_limit_exceeded
            currentTotal: '{{steps.checkDailyLimit.value}}'
```

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                    | Status |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-FLOW-STOP-001          | Flow stop action halts the automation with the specified status                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-FLOW-STOP-002          | Stop with status 'error' marks the run as failed; 'success' as completed                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-FLOW-STOP-003          | Optional output data is included in the run result                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-FLOW-STOP-004          | A stop reached inside a loop, or inside a path within a loop, ends the run: the remaining items and the actions after the loop do not run, and the caller receives the stop's own answer     | ✅     |
| APP-AUTOMATION-ACTION-FLOW-STOP-REGRESSION-2 | An order import stops at a cancelled order from inside a path inside its loop                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-FLOW-STOP-005          | A stop after a `webhook/response` ends the run without replacing the answer the response set, at the top level and inside a path, and the caller receives that response's status and body    | ✅     |
| APP-AUTOMATION-ACTION-FLOW-STOP-006          | A stop with status 'error' reached inside a path ends the run failed with the stop's message as its error, while a synchronous webhook caller still receives the stop's answer with HTTP 200 | ✅     |
| APP-AUTOMATION-ACTION-FLOW-STOP-007          | A stop with status 'error' in a record-triggered automation ends the run failed with the stop's message as its error                                                                         | ✅     |
| APP-AUTOMATION-ACTION-FLOW-STOP-008          | A stop with status 'error' ends the run failed even when an earlier step failed under `continueOnError`, and `continueOnError` on the stop itself does not turn it into a tolerated failure  | ✅     |

### A stop ends the run from any depth (`-004`)

`flow/stop` ends the run wherever it sits — at the top level, in a path, in a loop, or nested several levels deep — and the caller receives the stop's status, message and output. The same holds for a stop inside a path (see the path action's `-014`).

### A stop after a response keeps the response (`-005`)

A `webhook/response` sets the answer the caller receives; a `flow/stop` ends the run. When a stop runs after a response, the run ends there and the caller receives the response's status, headers and body — the stop's own `{ status, message }` is the answer only when no response was set before it (`-002`, `-004`). The common shape is a guard: answer `404` for an unknown record, then stop so nothing after it looks the record up (DEC-345).

### A stop with status 'error' fails the run (`-001`, `-006`, `-007`, `-008`)

A stop with `status: error` ends the run **failed**, with the stop's message as the run's error, wherever it sits; `continueOnError` does not tolerate it (a stop is a deliberate end, not a step failure to recover from); a synchronous webhook caller receives the stop's answer with HTTP 200; and any automation-failure trigger watching the automation fires (that trigger's `-005`). Decision: DEC-450.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/flow/stop.ts`
