# Notification Actions

> Notify people from a workflow: one notification per recipient, of a kind the app declares, sent where each recipient chose; or a text message through the operator's SMS gateway.

Use when the person asks: "notify me when someone mentions me on a ticket", "tell the assignee in the app", "text the customer when the order ships", "send an SMS reminder".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
notifications:
  kinds: [{ name: mention, label: Mentions, channels: { inApp: true, email: true } }]
tables:
  - name: tickets
    fields:
      [{ id: 1, name: title, type: single-line-text }, { id: 2, name: phone, type: phone-number }]
automations:
  - name: notify-mentions
    trigger: { type: comment, table: tickets, filter: { mentionsOnly: true } }
    actions:
      - name: notify
        type: notification
        operator: create
        props:
          kind: mention # a kind declared under notifications
          recipients: '{{trigger.mentions}}' # user ids
          source: { table: tickets, recordId: '{{trigger.record.id}}' }
          title: '{{trigger.comment.author.name}} mentioned you on {{trigger.record.title}}'
      - name: text
        type: notification
        operator: sms
        props:
          {
            to: '{{trigger.record.phone}}',
            body: 'Ticket {{trigger.record.title}} has a new comment.',
          }
```

<!-- sovrium:options NotificationActionSchema -->

## Constraints on `create`

- Props: `kind`, `recipients`, `title`, optional `source`, `body`. Writes one notification per recipient; each recipient's preference for that kind decides whether it shows in the app or arrives by email.
- `recipients` renders a list of user ids; an id naming nobody is skipped.
- `source` names the record by table and id only: no field of it is copied.
- In an app serving several customer organisations (**Organizations**), a run of one writes to its people and to staff; anybody else is skipped as an id naming nobody. A step of an automation declaring `organizations: all` that names a `source` is judged by the organisation of that record, and the notification belongs there. Once that organisation is closed, staff alone are told; a step naming no `source` writes to everyone it lists, so leave them out of the list. Without a `source` it writes to every recipient you name.
- A recipient who chose a periodic digest gets nothing yet: the notification is neither listed nor emailed, and is removed after `notifications.retention.days`.

## Constraints on `sms`

- `to` is one number or up to 10, each `+` and 8 to 15 digits. `body` is 1 to 1,600 characters. The output is `{ sent, ids }`, never the numbers.
- The operator configures the gateway with `SMS_GATEWAY_URL`, `SMS_GATEWAY_FORMAT` (`json` or `twilio`), `SMS_GATEWAY_TOKEN`, `SMS_GATEWAY_USER` and `SMS_FROM`, and allows countries with `SMS_ALLOWED_COUNTRY_CODES` (`33,32` or `*`). See **Environment Variables: Text Messages**.
- No gateway, or `SMS_ALLOWED_COUNTRY_CODES` unset, fails the step naming the variable. A recipient outside the list fails by its position.
- A malformed recipient is named by its position, never its number. Nothing is sent until every recipient passes.
- `SOVRIUM_AUTOMATION_SMS_PER_HOUR` (50) caps one automation's messages over 60 minutes. A step that would pass it sends none and fails.
- `retry` re-runs only when the gateway was never reached. A 3xx, a status outside 2xx or a timeout fails, saying how many went.
- An `http://` gateway with credentials refuses to start unless it is on this host.

## Prove it live

Mention a colleague in a ticket comment: her notifications list shows the title, and the run's `text` step reports `{ sent: 1 }`.
