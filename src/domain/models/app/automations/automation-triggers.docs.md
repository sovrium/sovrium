# Triggers Overview

> The trigger types at a glance: what starts each one, the context it exposes to the actions that follow, and how one automation starts on several.

Use when the person asks: "what can start an automation?", "run the same steps nightly and on demand", "start it from a webhook or by hand", "which trigger do I need?".

## Operation

`add_automation` takes `when: added`, `changed` or `schedule`. Every other trigger, and several triggers on one automation: edit the config.

## Config

```yaml
automations:
  - name: sync-stock
    triggers: # 1 to 10; trigger: {…} means exactly triggers: [{…}]
      - { name: nightly, type: cron, expression: '0 2 * * *', timezone: Europe/Paris }
      - { name: warehouse, type: webhook, method: POST }
      - { name: operator, type: manual, requiredRole: admin }
    actions:
      - name: pushStock
        type: http
        operator: post
        props:
          url: 'https://erp.riverside.example/stock-sync'
          body: { startedBy: '{{trigger.name}}' } # nightly, warehouse or operator
```

## Constraints on types

- `webhook`: an HTTP request hits its address; `{{trigger.data.body.*}}`, headers, query (**Webhook & Cron Triggers**). `cron`: a schedule elapses (**Scheduled Automations**).
- `record`: a record is created, updated, deleted or restored; `{{trigger.data.record.*}}` (**Record & Comment Triggers**). `comment`: a comment is posted (**Comment Trigger**).
- `auth`: a sign-up, sign-in and the like (**Auth & Form Triggers**). `form`: a form is submitted (**Form Submission Trigger**) or opens (**Form Opening and Config Triggers**).
- `manual`: a button, the chat or the trigger API; `{{trigger.input.*}}` (**Manual, Sub-Automation & Failure Triggers**). `automation-call` and `automation-failure`: **Called and Failure Triggers**.
- `email`, `folder`: **Email Trigger**, **Folder Trigger**. `config-applied`: **Form Opening and Config Triggers**.

## Constraints on `trigger`

- Everything a trigger carries is under `{{trigger.data.*}}`; every run reads `{{trigger.type}}` and `{{trigger.name}}`. `record`, `comment`, `threadParticipants`, `mentions`, `mentionedEmails`, `input`, `caller` and `depth` also have a short form: `{{trigger.record.name}}` reads as `{{trigger.data.record.name}}`.
- `{{trigger.body}}` does not resolve: a webhook body is at `{{trigger.data.body.*}}`. `{{trigger.inputData}}` does not resolve: the callee reads `{{trigger.input.*}}`. An unresolved path renders empty, without an error.

## Constraints on several triggers

- A trigger's `name` is kebab-case, at most 50 characters, unique in the automation; left out, its type. The run history records and filters on it. To run a different step per trigger, branch on `{{trigger.name}}` with a `path` step.
- Each trigger keeps its own rules: the manual trigger's `requiredRole` does not close the webhook, and the webhook's auth does not open the manual endpoint.
- Refused: `trigger` and `triggers` together; a second `webhook`, `manual`, `form` or `automation-call`; a repeated `cron`, `record`, `auth`, `comment` or `automation-failure` without a `name`; two record triggers on the same event of the same table.
- An event matching several triggers starts one run, under the first listed. Two schedules due at the same tick start one run.
- A `webhook/response` step in a run another trigger started is recorded `skipped`.

## Prove it live

`sovrium validate` passes. Call the webhook: the run history shows the run under the trigger name `warehouse`.
