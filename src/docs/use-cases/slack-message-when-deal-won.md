# Slack message when a deal is won

> Post a message to a Slack channel when a record reaches a stage, such as a deal marked Won.

Use when the person asks: "post in Slack when we win a deal", "tell the team on Slack about each new order", "send a Slack alert".

## What it means

Slack is an outside service, reached through a `connection` whose token is an environment variable. The library recipe `record-to-slack` installs the connection and an automation; the trigger is then narrowed to a deal turning `Won`.

## Config

Declare the variable, then install the recipe in the project folder:

```bash
sovrium library add recipe/record-to-slack --set channel=sales --set table=deals --set titleField=name
```

Then edit the installed automation's trigger:

```yaml
env:
  - key: SLACK_BOT_TOKEN
connections:
  - $ref: ./library/connection/slack.yaml
automations:
  - name: record-to-slack
    trigger:
      type: record
      table: deals
      events: [update]
      watchFields: [stage]
      condition:
        conditions: [{ field: '{{trigger.data.record.stage}}', operator: equals, value: Won }]
    actions:
      - name: announce
        type: connection
        operator: call
        props:
          connection: slack
          operation: post-message
          params: { channel: sales, text: 'Won: {{trigger.data.record.name}}' }
```

## Engine features

- **The Library of Ready-Made Pieces**: `sovrium library add` and its `--set` values.
- **Connections** (`automations/automation-connections`): the token read from `SLACK_BOT_TOKEN`.
- **Record & Comment Triggers**: `watchFields` and `condition`.

## Prove it live

`sovrium validate` passes. `sovrium automations test record-to-slack --input run.json`, with a deal whose `stage` is `Won` under `trigger.record`, ends `skipped` naming `SLACK_BOT_TOKEN` until it is set, then posts one message.

## When they say it's wrong

- "Nothing in Slack": invite the bot to the channel, then check `SLACK_BOT_TOKEN`.
- "Microsoft Teams instead": the recipe `record-to-teams-channel`.
