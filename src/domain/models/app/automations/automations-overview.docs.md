# Automations Overview

> A trigger (or a list of them) paired with an ordered list of actions. This page covers how data flows between steps, and what the whole run is bounded by.

Use when the person asks: "when X happens, do Y", "automate this for me", "send an email when an order arrives", "every morning, do something".

## Operation

`add_automation` covers one step on a kind of thing: on `added`, `changed` (with `if`) or a `schedule`, `do: email` (`to`, `subject`, `message`) or `do: set` (a detail to a value):

```bash
sovrium op add_automation --json '{"name": "New order alert", "entity": "Orders", "when": "added", "do": "email", "to": "sales@riverside.example", "subject": "New order {Reference}", "message": "A new order arrived."}'
```

Anything else (several steps, a webhook, another action): edit the config.

## Config

```yaml
tables:
  - name: orders
    fields:
      [{ id: 1, name: reference, type: single-line-text }, { id: 2, name: amount, type: decimal }]
automations:
  - name: new-order-alert
    label: Notify the team about new orders
    trigger: { type: record, table: orders, events: [create] }
    actions:
      - name: notifyTeam
        type: email
        operator: send
        props:
          to: sales@riverside.example
          subject: 'New order {{trigger.data.record.reference}}'
          body: 'Amount: {{trigger.data.record.amount}}'
    timeout: 60000 # milliseconds for the whole run
```

<!-- sovrium:options AutomationInputSchema depth=1 -->

## Constraints

- Needs `trigger` (or a `triggers` list of up to ten, never both) and at least one action. The actions run in order.
- `name` is the identity: the webhook address and a call from another automation use it.
- `timeout` bounds the run, 1000 to 3600000 milliseconds; without it, 15 minutes (**Retry & Failure Handling**).
- A `manual` trigger also makes the automation an MCP tool, which an AI client may start exactly when its account may start it by name.
- `sovrium import` writes each missing parameter as `{{todo.<name>}}` and sets `enabled: false`. Switched on, `sovrium validate` and startup refuse it until every placeholder holds a value, naming the step and parameter.
- Who a run acts as, and how many run at once: **Run Identity and Concurrency**. The blocks it reaches for: `actions` (reusable templates for the `ref` action), `connections` (stored credentials), `env` (variables and secrets).

## Constraints on templates

- `{{trigger.data.<field>}}`: what the trigger carried (**Triggers Overview**). `{{trigger.name}}`: the trigger's `name`, else its type; `{{trigger.type}}` its type.
- `{{stepName.result}}`: the output of an earlier step, by `name`.
- `$env.VAR_NAME`: from the declared `env` block, resolved in the text you wrote, never in a value a template brings in. `$connection.NAME`: a connection's credentials.
- `{{helperName arg "lit"}}`: text, number, date, logic and list helpers, nested with parentheses (**Template Helpers**).
- A path that does not resolve renders empty, without an error.
- Every step that ran exposes `steps.<name>.durationMs`, `steps.<name>.status` (`completed`, or `failed` under `continueOnError`) and `steps.<name>.error.message`; an `http` step adds `error.code`.
- `durationMs` counts every retry and wait: measure one request on a step with no retry policy.
- `error.message` is the full reason the operator sees, even when the person who started the run sees only `Resource not found`: write it only where every reader may know why.
- An output already holding `status` or `error` keeps its own, so `{{steps.ship.status}}` reads what a `code` step returned.

## Prove it live

Create an order: the run history of `new-order-alert` shows one completed run, and sales receives the email.
