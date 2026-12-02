# Triggers Overview

> The trigger types at a glance: what starts each one, the context it exposes to the actions that follow, and how one automation starts on several.

A trigger is the event that starts an automation. Declare one `trigger` whose `type` picks the variant, or a `triggers` list to start on several events.

```yaml
automations:
  - name: order-webhook
    trigger:
      type: webhook
      method: POST
    actions:
      - { name: ack, type: webhook, operator: response, props: { status: 202 } }
```

## The catalogue

| `type`               | Fires when                                                 | Key context exposed                                            |
| -------------------- | ---------------------------------------------------------- | -------------------------------------------------------------- |
| `webhook`            | An inbound HTTP request hits the automation's endpoint     | `{{trigger.data.body.*}}`, headers, query                      |
| `cron`               | A cron schedule elapses                                    | the scheduled time                                             |
| `record`             | A record is created, updated or deleted in a watched table | `{{trigger.data.record.*}}`                                    |
| `auth`               | An authentication event occurs                             | the auth event and the user                                    |
| `form`               | A top-level form is submitted, or opens (`event: opened`)  | `{{trigger.data.*}}`, the form values, or the form's addresses |
| `manual`             | An operator presses a button, or the trigger API is called | `{{trigger.input.*}}`; over the API, also `{{trigger.data.*}}` |
| `automation-call`    | Another automation invokes this one                        | `{{trigger.input.*}}`, `{{trigger.caller}}`                    |
| `automation-failure` | A watched automation fails                                 | the failed run and its error                                   |
| `comment`            | A comment is created on a record                           | the comment and its record                                     |
| `config-applied`     | The database records a configuration for the first time    | the versions, the source, the changed files and page paths     |

**Webhook & Cron Triggers**, **Record & Comment Triggers**, **Auth & Form Triggers** and **Manual, Sub-Automation & Failure Triggers** document each type in full.

## What `trigger` holds

Everything a trigger carries is under `{{trigger.data.*}}`, and every run reads `{{trigger.type}}` and `{{trigger.name}}`. Eight keys also have a short form: `record`, `comment`, `threadParticipants`, `mentions`, `mentionedEmails`, `input`, `caller` and `depth`. So `{{trigger.record.name}}` and `{{trigger.data.record.name}}` read the same value.

:::details When a trigger path renders empty

- `{{trigger.body}}` does not resolve. A webhook body is at `{{trigger.data.body.*}}`.
- `{{trigger.inputData}}` does not resolve. `inputData` is the caller's property; the callee reads `{{trigger.input.*}}`.
- A path that does not resolve renders empty without an error, so check a blank field against this list.

:::

## Several triggers

`triggers` takes 1 to 10 trigger objects, each starting the same actions. `trigger: {…}` means exactly `triggers: [{…}]`.

```yaml
automations:
  - name: sync-stock
    triggers:
      - { name: nightly, type: cron, expression: '0 2 * * *', timezone: Europe/Paris }
      - { name: warehouse, type: webhook, method: POST }
      - { name: operator, type: manual, requiredRole: admin }
    actions:
      - name: pushStock
        type: http
        operator: post
        props:
          url: 'https://erp.example.com/stock-sync'
          body: { startedBy: '{{trigger.name}}' } # nightly, warehouse or operator
```

A trigger's `name` is kebab-case, at most 50 characters, unique in the automation. Left out, it is the trigger's type. The run history records and filters on it. To run a different step per trigger, branch on `{{trigger.name}}` with a `path` step.

Each trigger keeps its own rules: the manual trigger's `requiredRole` does not close the webhook, and the webhook's auth does not open the manual endpoint.

:::details When a `triggers` list is refused or merged

- `trigger` and `triggers` together are refused.
- A `webhook`, `manual`, `form` or `automation-call` trigger appears at most once. A repeated `cron`, `record`, `auth`, `comment` or `automation-failure` trigger needs a `name`.
- Two record triggers on the same event of the same table are refused: one write would start two runs.
- An event matching several triggers starts one run, under the first one listed. Two schedules due at the same tick start one run.
- A `webhook/response` step in a run another trigger started is recorded `skipped`.
- `aiAccess` needs a manual trigger, and is refused on an automation reaching an `instance` step, directly or through a template or a called automation.

:::

## When a form opens

`event: opened` runs a form trigger once per opening of the form instead of on each submission, the moment to send invitations.

```yaml
automations:
  - name: invite-to-survey
    trigger: { type: form, form: workshop-feedback, event: opened }
    actions:
      - { name: people, type: record, operator: list, props: { table: invitees } }
      - name: invite
        type: loop
        operator: each
        props:
          items: '{{people.records}}'
          actions:
            - name: send
              type: email
              operator: send
              props:
                to: '{{loop.item.email}}'
                subject: Tell us how the workshop went
                body: 'The survey is open: {{trigger.data.shortUrls.[0]}}'
```

An opening is the form's `opensAt` passing, or a `draft` form being published. The run reads `{{trigger.data.form}}`, `url`, `shortUrls`, `opensAt` and `closesAt`; no person is in it.

:::details When an opening sends nothing

- A form first seen already open. Ship it as a draft, or with an `opensAt`.
- An `opensAt` that passed while the server was stopped, once the form's `closesAt` has passed too. Before that, it runs at the next start.
- A form that already holds its `maxSubmissions` answers.
- An `email/suppress` step behind a submission is refused; behind an opening it is allowed.

:::

## When a configuration is applied

`config-applied` starts its automation the first time the database records a configuration: at a start after a deploy, or on a reload of an edited file. A restart on the same configuration starts nothing.

```yaml
automations:
  - name: announce-publication
    trigger: { type: config-applied }
    actions:
      - name: tell-the-team
        type: http
        operator: post
        props:
          url: $env.TEAM_WEBHOOK_URL
          body: { text: 'Version {{trigger.data.version}} is live: {{trigger.data.pages}}' }
```

The run reads `{{trigger.data.version}}` (a sha256 of the configuration as written), `previousVersion`, `source` (`start` or `reload`), `files`, `pages` (the paths added, removed or changed) and `appliedAt`. It never receives the configuration's content or a variable's value.

:::details When a configuration is not announced

- Changing only an environment variable's value, or reformatting a file, keeps the same version.
- Going back to an earlier configuration announces nothing: each version is announced once per database, across all servers.
- A run a stop cuts in the middle is closed as interrupted and not started again.

:::
