# Trigger Type: Automation Failure

> **Feature Area**: Automations - Automation Failure Trigger
> **Schema**: `src/domain/models/app/automations/trigger/automation-failure.ts`

## US-AUTOMATIONS-TRIGGERS-AUTOMATION-FAILURE: Automation Failure Trigger

**As a** developer,
**I want to** configure an automation-failure trigger that fires when other automations fail,
**so that** I can build custom failure-response workflows (Slack alerts, PagerDuty, Jira tickets) using the same actions available everywhere else.

### Overview

The `automation-failure` trigger fires when an automation fails **after exhausting all retries**. It enables composable failure handling: instead of a limited `onFailure` notification block, developers build full automations with access to the entire action catalog.

- **Without `automations` filter**: fires on ANY automation failure (global error handler)
- **With `automations` filter**: fires only for the listed automation names

Automations with this trigger type are **excluded from triggering other automation-failure triggers** to prevent infinite failure cascades.

### Configuration

```yaml
automations:
  # Global failure handler — fires on ANY automation failure
  - name: global-failure-alert
    trigger:
      type: automation-failure
    actions:
      - name: notify-slack
        type: http
        operator: request
        props:
          url: $env.SLACK_WEBHOOK_URL
          method: POST
          body:
            text: ':x: Automation *{{trigger.data.automationName}}* failed: {{trigger.data.error}}'
            blocks:
              - type: container
                text:
                  type: mrkdwn
                  text: |
                    *Automation Failed*
                    Name: `{{trigger.data.automationName}}`
                    Error: {{trigger.data.error}}
                    Attempt: {{trigger.data.attempt}}/{{trigger.data.maxAttempts}}
                    Run: {{trigger.data.runId}}
                    Failed at: {{trigger.data.failedAt}}

  # Specific failure handler — only for payment automations
  - name: payment-failure-alert
    trigger:
      type: automation-failure
      automations:
        - process-payment
        - refund-payment
        - subscription-renewal
    actions:
      - name: alert-ops
        type: email
        operator: send
        props:
          to: ops-team@example.com
          subject: 'URGENT: Payment automation failed — {{trigger.data.automationName}}'
          body: |
            <h2>Payment Automation Failure</h2>
            <p><strong>Automation:</strong> {{trigger.data.automationName}}</p>
            <p><strong>Error:</strong> {{trigger.data.error}}</p>
            <p><strong>Attempt:</strong> {{trigger.data.attempt}} of {{trigger.data.maxAttempts}}</p>
            <p><strong>Run ID:</strong> {{trigger.data.runId}}</p>
            <p><strong>Started:</strong> {{trigger.data.startedAt}}</p>
            <p><strong>Failed:</strong> {{trigger.data.failedAt}}</p>
      - name: create-incident
        type: http
        operator: request
        props:
          url: $env.PAGERDUTY_EVENTS_URL
          method: POST
          body:
            routing_key: $env.PAGERDUTY_ROUTING_KEY
            event_action: trigger
            payload:
              summary: 'Payment automation {{trigger.data.automationName}} failed'
              severity: critical
              source: sovrium
```

### Trigger Data Context

When fired, the automation-failure trigger provides the following data to downstream actions:

| Property                      | Type   | Description                                         |
| ----------------------------- | ------ | --------------------------------------------------- |
| `trigger.data.automationName` | string | Name of the failed automation                       |
| `trigger.data.runId`          | string | Run ID from the Runs API                            |
| `trigger.data.error`          | string | Error message from the failed step                  |
| `trigger.data.attempt`        | number | Which attempt failed (e.g., 3 of 3)                 |
| `trigger.data.maxAttempts`    | number | Max attempts configured in retry config             |
| `trigger.data.startedAt`      | string | ISO 8601 timestamp of the run start                 |
| `trigger.data.failedAt`       | string | ISO 8601 timestamp of the final failure             |
| `trigger.data.triggerType`    | string | What triggered the failed automation (e.g., "cron") |

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                              | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AUTOMATION-TRIGGER-FAILURE-001 | automation-failure trigger without automations filter fires on any automation failure                                                                                                                  | ✅     |
| APP-AUTOMATION-TRIGGER-FAILURE-002 | automation-failure trigger with automations filter fires only for listed automations                                                                                                                   | ✅     |
| APP-AUTOMATION-TRIGGER-FAILURE-003 | automation-failure trigger provides error details in trigger context (automationName, runId, error, etc.)                                                                                              | ✅     |
| APP-AUTOMATION-TRIGGER-FAILURE-004 | Automations with automation-failure trigger do NOT trigger other automation-failure triggers (cascade prevention)                                                                                      | ✅     |
| APP-AUTOMATION-TRIGGER-FAILURE-005 | A watched automation that ends by a `flow/stop` with status 'error', at the top level or inside a path, fires the trigger, with the stop's message as the error; a stop with status 'success' does not | ✅     |
| APP-AUTOMATION-TRIGGER-FAILURE-006 | A switched-off (`enabled: false`) workflow with an automation-failure trigger does not run when an automation fails, leaves no run in the history, while a switched-on one beside it runs              | ✅     |

### Competitive Analysis

| Platform       | Feature                 | Implementation                                         | Sovrium Approach                                                     |
| -------------- | ----------------------- | ------------------------------------------------------ | -------------------------------------------------------------------- |
| Zapier         | Failure notifications   | Built-in email to Zap owner, no custom handling        | Platform email + composable failure automations with full action set |
| n8n            | Error Trigger node      | Dedicated trigger fires on workflow error, full access | Same concept — automation-failure trigger with full action catalog   |
| Make.com       | Error handler route     | Per-scenario error route with limited action types     | Global or per-automation filter, uses same actions as normal flows   |
| Power Automate | Run-after configuration | Per-action "run after failed" branching                | Separate automation — cleaner separation of concerns                 |

### Implementation References

- **Schema**: `src/domain/models/app/automations/trigger/automation-failure.ts`
- **Index**: `src/domain/models/app/automations/trigger/index.ts`
- **Related trigger**: [automation-call.md](automation-call.md) — Automation Call trigger (sub-workflows)
- **Related action (call)**: [../actions/automation/call.md](../actions/automation/call.md) — Can call other automations from failure handlers
- **Retry & failure overview**: [../retry-and-failure.md](../retry-and-failure.md) — Platform notifications and retry config
