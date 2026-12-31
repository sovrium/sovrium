# Called and Failure Triggers

> An automation other automations call as a sub-workflow, and one that runs after a watched automation fails.

Use when the person asks: "reuse the same steps in several automations", "when the nightly sync fails, email me", "one automation calls another", "alert on any failed automation".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: notify-customer
    trigger:
      type: automation-call
      inputSchema: { customerId: { type: string } } # omitted: anything is accepted
    actions:
      - name: say
        type: email
        operator: send
        props:
          {
            to: ops@riverside.example,
            subject: 'Customer {{trigger.input.customerId}}',
            body: 'Called by {{trigger.caller}}.',
          }
  - name: failure-alert
    trigger:
      type: automation-failure
      automations: [notify-customer] # omit to watch every automation
    actions:
      - name: alert
        type: email
        operator: send
        props:
          {
            to: ops@riverside.example,
            subject: 'An automation failed',
            body: 'Check the run history.',
          }
```

<!-- sovrium:options AutomationCallTriggerSchema -->

<!-- sovrium:options AutomationFailureTriggerSchema -->

## Constraints

- The callee reads `{{trigger.input.*}}`, `{{trigger.caller}}` and `{{trigger.depth}}`. The caller's `maxDepth` (10 by default) stops a chain that calls itself. Calling and returning: **Sub-Workflow Actions**.
- `automation-failure` fires after a watched automation fails, so one automation handles failures for several. It cannot change the failed run; recovery inside a run is **Retry & Failure Handling**.
- Refused: `automations: []`. Omit the key to watch every automation.

## Prove it live

Make `notify-customer` fail (a test run with a step that errors): `failure-alert` appears in the run history right after it, and ops receives the alert.
