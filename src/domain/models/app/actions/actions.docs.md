# Reusable Actions

> Declare a step once in the top-level `actions` library and invoke it from any automation with a `$ref`, so a shared step has one source of truth.

Use when the person asks: "every automation posts to Slack the same way, make it one place", "change the alert message everywhere at once", "let my assistant ping the on-call team".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env:
  - { key: SLACK_WEBHOOK_URL, description: Slack incoming webhook URL }
actions:
  - name: notify-team # kebab-case, unique across the app
    variables: { channel: general, message: Something happened. } # defaults
    action:
      type: http
      operator: post
      props:
        url: $env.SLACK_WEBHOOK_URL
        body: { channel: '$channel', text: '$message' }
automations:
  - name: order-alert
    trigger: { type: record, table: orders, events: [create] }
    actions:
      - { name: alert, $ref: notify-team, $vars: { message: 'New order.' } }
      - { name: escalate, $ref: notify-team, $vars: { channel: ops, message: 'Check stock.' } }
tables:
  - { name: orders, fields: [{ id: 1, name: reference, type: single-line-text }] }
```

<!-- sovrium:options ActionTemplateSchema depth=1 -->

<!-- sovrium:options ActionRefSchema -->

## Constraints

- `action` is the step itself: any `type` and `operator` an automation step accepts. The template carries no step name: the call site's `name` names it in the automation and its run history.
- `type: ref` is optional; a `$ref` is enough.
- A placeholder is `$` and a name (`$message`, `$channel`); it resolves in any string inside `action`. `$vars` wins over the template's `variables` defaults.
- Unknown names are left alone, so `$env.SLACK_WEBHOOK_URL` and `{{trigger.data.id}}` still resolve later.
- A variable's value is never read as template syntax: a value holding `{{…}}`, `$env.` or `$name` arrives as those characters.
- In a `code` action, a variable filled from the run is a value: write it between quotes (`'$client'`) for a text; a number or a yes/no needs none. A text outside quotes is refused before the code runs. A default, or a word written in `$vars`, is written as is.
- A template's `action` may itself be a `$ref`, and so may a step in its branches or loop body: the run follows each one, and passes the variables on to the template it names.
- A step used by one automation belongs inline in it.

## Constraints on AI clients

- A template is not an MCP tool and has no permission of its own. Call it from an automation with `trigger: { type: manual, requiredRole: member }` and a `description`: that automation is the tool.
- An AI client connected to an account is offered that automation exactly when the account may start it. The template then runs as that account, so the table, field and row rules bound every record it touches.

## Constraints refused

- Two templates with the same `name`.
- A template named `ref`, which is reserved for code actions.
- A `$ref` naming a template that does not exist, caught at startup.
- A loop or path template whose inner steps share a name. Give each step its own name.
- A `{{…}}` in the source of a `code` action's step inside a loop or a branch. Pass it through `inputData`. Top comment lines of the code are not read.
- An `ssh` command that reads a variable the call fills from the run. Take it out of `command` and write `args: ['--', '$region']`, or use `stdin`. Filled from `$env`, it is refused there too: write the word in the config, or keep the value on the host.
- An automation or template that expands to more than 10,000 steps once its templates and calls are inlined, each use counted (a template used several times inside another multiplies). The run stops at the same bound.
- A chain of `$ref`s that comes back to a template it left, naming the templates of the cycle. Remove one of the `$ref` steps.

## Prove it live

`sovrium validate` passes. Creating an `orders` record starts `order-alert`; its run history lists the steps `alert` and `escalate`, each posting its own message.
