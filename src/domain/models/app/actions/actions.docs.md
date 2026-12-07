# Reusable Actions

> Declare a step once in the top-level `actions` library and invoke it from any automation with a `ref`, so a shared step has one source of truth.

`actions` is a library of named steps. Define a step once, with `$variable` placeholders, and call it from any automation, so a change is made in one place.

```yaml
env:
  - { key: SLACK_WEBHOOK_URL, description: Slack incoming webhook URL }

actions:
  - name: notify-slack
    action:
      type: http
      operator: post
      props:
        url: $env.SLACK_WEBHOOK_URL
        body: { text: '$message' }
```

Invoke it with `$ref`, passing the values in `$vars`:

```yaml
automations:
  - name: order-alert
    trigger: { type: record, table: orders, events: [create] }
    actions:
      - name: alert # the step's name in this automation and its run history
        $ref: notify-slack
        $vars: { message: 'New order recorded.' }
```

`type: ref` is optional; a `$ref` is enough.

In an automation, a template's `action` may itself be a `$ref`, and so may a step in its branches or loop body: the run follows each one. A template whose `action` is a `$ref` passes its variables on to the template it names.

<!-- sovrium:options ActionTemplateSchema depth=1 -->

`name` is a kebab-case identifier, unique across the app. `action` is the step itself, any `type` and `operator` an automation step accepts. The template carries no step name: the call site names it.

<!-- sovrium:options ActionRefSchema -->

## Variables

A placeholder is `$` and a name: `$message`, `$channel`. It resolves in any string inside `action`. `$vars` wins over the template's own `variables` defaults. Unknown names are left alone, so `$env.SLACK_WEBHOOK_URL` and `{{trigger.data.id}}` still resolve later.

```yaml
env:
  - { key: SLACK_WEBHOOK_URL, description: Slack incoming webhook URL }

actions:
  - name: notify-team
    variables:
      channel: general
      message: Something happened.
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
```

A variable's value is never read as template syntax. A value holding `{{…}}`, `$env.` or `$name` arrives as those characters, also inside `{{uppercase $name}}`, from `context.actions.ref('<name>', vars)` and as an MCP tool.

## Running a template from an AI client

A template is not an MCP tool: it has no permission of its own. Call it from an automation with a manual trigger, and that automation is the tool.

```yaml
env:
  - { key: SLACK_WEBHOOK_URL, description: Slack incoming webhook URL }

actions:
  - name: notify-team
    variables: { channel: general, message: Something happened. }
    action:
      type: http
      operator: post
      props:
        url: $env.SLACK_WEBHOOK_URL
        body: { channel: '$channel', text: '$message' }

automations:
  - name: page-on-call
    description: Ask the on-call team to look at the shop now.
    trigger: { type: manual, requiredRole: member }
    actions:
      - {
          name: page,
          $ref: notify-team,
          $vars: { channel: on-call, message: 'Please check the shop.' },
        }
```

An AI client connected to an account is offered the automation exactly when that account may start it. The template then runs as that account, so the table, field and row rules bound every record it touches.

:::details When a template is refused

- Two templates with the same `name`.
- A template named `ref`, which is reserved for code actions.
- A `$ref` naming a template that does not exist, caught at startup.
- A loop or path template whose inner steps share a name. Give each step its own name.
- A `code` action's source is never filled from arguments. Pass them through its `inputData`.
- An automation or a template that expands to more than 10,000 steps once its templates and calls are inlined, each use counted: a template used several times inside another multiplies. The run stops at the same bound.
- A chain of `$ref`s that comes back to a template it left is warned about at `sovrium validate` and at start, naming the templates. The repeated step fails when it runs. From 0.50.0 the app is refused.

:::

A step used by one automation belongs inline in it.
