# Action Type: Delay

> **Feature Area**: Automations - Delay Action
> **Schema**: `src/domain/models/app/automations/actions/delay/index.ts`

## US-AUTOMATIONS-ACTIONS-DELAY-001: Delay Action

**As a** developer,
**I want to** configure delay actions with the `wait` operator,
**so that** automations can pause execution for a specified duration or until a specific datetime.

### Overview

The delay action pauses automation execution. It supports two modes: a relative `duration` (e.g., "24h", "30m", "5s") for waiting a fixed amount of time, and an absolute `until` datetime for scheduling resumption at a specific point in time. This enables follow-up sequences, scheduled notifications, and time-sensitive workflows.

### Configuration

```yaml
automations:
  - name: follow-up-sequence
    trigger:
      type: auth
      events: [signUp]
    actions:
      - name: sendWelcome
        type: email
        operator: send
        props:
          to: '{{trigger.data.user.email}}'
          subject: Welcome!
          body: Thanks for joining!

      # Wait 24 hours before follow-up
      - name: waitBeforeFollowUp
        type: delay
        operator: wait
        props:
          duration: '24h'

      - name: sendFollowUp
        type: email
        operator: send
        props:
          to: '{{trigger.data.user.email}}'
          subject: Getting started guide
          body: Here are some tips...

  - name: scheduled-report
    trigger:
      type: manual
    actions:
      # Wait until specific datetime
      - name: waitUntilMonday
        type: delay
        operator: wait
        props:
          until: '2025-01-06T09:00:00Z'
```

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                                                                                                                                         | Status |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-DELAY-WAIT-001          | Delay action pauses execution for a specified duration (e.g., "24h", "30m")                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-DELAY-WAIT-002          | Delay action supports waiting until a specific datetime                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-DELAY-WAIT-003          | A wait longer than one minute parks the run as waiting-delay with its resume time, instead of being shortened                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-DELAY-WAIT-004          | Once its resume time has passed the sweep resumes the same run exactly once, and the route is token-gated                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-DELAY-WAIT-005          | A run waiting until the day before resumes with the outputs of the steps that ran before the wait, without running them again                                                                     | ✅     |
| APP-AUTOMATION-ACTION-DELAY-WAIT-006          | An until without an offset, or a bare date, is read in the operator time zone                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-DELAY-WAIT-007          | A waiting run survives a restart, and a run whose time passed while the server was stopped resumes when it starts                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-DELAY-WAIT-008          | A waiting run can be cancelled, and is never resumed afterwards                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-DELAY-WAIT-009          | A run resumes against the current configuration, and is cancelled when its wait step no longer exists                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-DELAY-WAIT-010          | A duration longer than 90 days is refused when the configuration is validated                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-DELAY-WAIT-011          | An until that resolves more than 90 days ahead fails the wait step, naming the ceiling, and never parks                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-DELAY-WAIT-012          | A long wait inside a loop parks the run and resumes it on the item it paused on, with the outputs of earlier items and earlier steps intact                                                       | ✅     |
| APP-AUTOMATION-ACTION-DELAY-WAIT-013          | The runs list filters waiting runs and shows when each resumes                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-DELAY-WAIT-014          | Time spent waiting does not count against the automation timeout                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-DELAY-WAIT-015          | A long wait parks and resumes the same way on SQLite and on PostgreSQL                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-DELAY-WAIT-016          | A long wait inside a path branch resumes in that branch, even when the branch would no longer be chosen                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-DELAY-WAIT-017          | A run paused inside a loop is cancelled, saying why, when the loop body no longer holds its wait step, and resumes against the current body when it does                                          | ✅     |
| APP-AUTOMATION-ACTION-DELAY-WAIT-018          | Erasing an account cancels the waiting runs that captured its values, so the step after the wait never acts for an erased person                                                                  | ✅     |
| APP-AUTOMATION-ACTION-DELAY-WAIT-019          | A run parked before a restart onto a configuration that declares no long wait is still swept, and is cancelled saying the automation changed while it waited                                      | ✅     |
| APP-AUTOMATION-ACTION-DELAY-WAIT-020          | A waiting run that is cancelled keeps what its trigger's `history` level keeps: `minimal` and `none` keep the row with its error and neither trigger data nor steps, `full` keeps both            | ✅     |
| APP-AUTOMATION-ACTION-DELAY-WAIT-021          | A waiting run cancelled because its wait step left the configuration keeps what its trigger's `history` level keeps                                                                               | ✅     |
| APP-AUTOMATION-ACTION-DELAY-WAIT-022          | A waiting run cancelled because its automation left the configuration keeps its row alone, since the level it was started under can no longer be read                                             | ✅     |
| APP-AUTOMATION-ACTION-DELAY-WAIT-023          | Erasing an account cancels the runs waiting on an approval that captured its values, as it cancels those waiting on a delay, and an answer to their request is answered `409` and resumes nothing | ✅     |
| APP-AUTOMATION-ACTION-DELAY-WAIT-REGRESSION-2 | A follow-up scheduled a day ahead waits durably, survives a restart and resumes once                                                                                                              | ✅     |

### Waits longer than one minute

A wait of one minute or less sleeps in place, so a synchronous webhook still answers with what the steps after it produced. A longer wait parks the run: the run reads `waiting-delay` with the instant it resumes, and the server resumes the same run within about a minute after that instant — or when it next starts, if it was stopped. The steps after the wait read the outputs of the steps before it, which never run twice. A wait may last at most 90 days. Inside a loop or a path branch a long wait parks the run the same way: it resumes on the item it paused on, or in the branch it was in, and the loop then walks its remaining items, each of which may park the run again. If the automation was edited while the run waited, the run continues only when every step on its way to the wait still carries the same name; otherwise it is cancelled with a message naming the missing step, even when the edited configuration no longer declares any long wait. Erasing an account cancels the waiting runs that captured its values, those waiting on an approval as well as those waiting on a delay, and the request such a run waited on answers `409` (DEC-1379). A reminder further out than 90 days, or one that must follow a date edited later, belongs to a schedule trigger that reads the records due.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/delay/index.ts`
- **Spec**: `specs/automations/actions/delay.spec.ts`

---

## US-AUTOMATIONS-ACTIONS-DELAY-QUEUE: Queue Delay Action

**As a** developer,
**I want to** configure a queue delay action that processes items sequentially,
**so that** I can safely interact with rate-limited external APIs without triggering throttling errors.

### Overview

The queue delay action (`operator: queue`) works like Zapier's "Delay After Queue" — it holds incoming automation runs and processes them one at a time in FIFO order with a configurable delay between each item. This is distinct from the per-automation `concurrency` config: concurrency controls how many _runs_ execute simultaneously, while the queue delay is an _in-workflow bottleneck_ that spaces out actions within or across runs.

Use cases:

- **Rate-limited APIs**: Space out API calls to stay under rate limits (e.g., 1 request per second)
- **Sequential processing**: Ensure items are processed in arrival order with guaranteed spacing
- **Batch throttling**: Process webhook bursts at a controlled pace

### Configuration

```yaml
automations:
  - name: sync-to-crm
    trigger:
      type: webhook
      method: POST
    actions:
      # Queue ensures only one request at a time with 2s between each
      - name: throttle
        type: delay
        operator: queue
        props:
          interval: '2s' # Minimum time between processing each queued item

      - name: push-to-crm
        type: http
        operator: request
        props:
          url: 'https://api.crm.example.com/contacts'
          method: POST
          body: '{{trigger.data.body}}'
```

### Acceptance Criteria

| Spec ID                                        | Criterion                                                                         | Status |
| ---------------------------------------------- | --------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-DELAY-QUEUE-001          | Queue delay action holds items and processes them one at a time in FIFO order     | ✅     |
| APP-AUTOMATION-ACTION-DELAY-QUEUE-002          | Queue delay respects configured interval between processing each item             | ✅     |
| APP-AUTOMATION-ACTION-DELAY-QUEUE-003          | An interval longer than one minute is refused when the configuration is validated | ✅     |
| APP-AUTOMATION-ACTION-DELAY-QUEUE-REGRESSION-2 | A throttle longer than one minute is refused at validation                        | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/delay/queue.ts`
- **Index**: `src/domain/models/app/automations/actions/delay/index.ts`

---

## US-AUTOMATIONS-ACTIONS-DELAY-WEBHOOK: Webhook

**As a** developer,
**I want to** configure a delay webhook action,
**so that** automations can pause execution until an external system calls back via webhook, enabling async integration patterns like payment confirmations or external approvals.

### Configuration

```yaml
automations:
  - name: payment-flow
    trigger:
      type: webhook
      method: POST
    actions:
      - name: initiatePayment
        type: http
        operator: post
        props:
          url: 'https://payment.example.com/charge'
          body:
            amount: '{{trigger.data.amount}}'
            callbackUrl: '{{app.baseUrl}}/api/automations/callback/{{automation.runId}}'

      - name: waitForConfirmation
        type: delay
        operator: webhook
        props:
          timeout: 1h
          onTimeout: error
          expectedData:
            status: string
            transactionId: string

      - name: updateOrder
        type: record
        operator: update
        props:
          table: orders
          filter:
            logic: and
            conditions:
              - field: id
                operator: equals
                value: '{{trigger.data.orderId}}'
          data:
            paymentStatus: '{{steps.waitForConfirmation.data.status}}'
            transactionId: '{{steps.waitForConfirmation.data.transactionId}}'
```

### Acceptance Criteria

| Spec ID                                          | Criterion                                                                                                                                       | Status |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-DELAY-WEBHOOK-001          | Delay webhook action pauses execution until a callback is received                                                                              | ✅     |
| APP-AUTOMATION-ACTION-DELAY-WEBHOOK-002          | The `delay:webhook` action times out when no callback is received within the specified timeout, and the run continues carrying `timedOut: true` | ✅     |
| APP-AUTOMATION-ACTION-DELAY-WEBHOOK-003          | A timeout longer than one minute parks the run until its deadline, then resumes it with timedOut true                                           | ✅     |
| APP-AUTOMATION-ACTION-DELAY-WEBHOOK-REGRESSION-2 | An order waits two hours for its payment and moves on when the deadline passes                                                                  | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/delay/webhook.ts`
