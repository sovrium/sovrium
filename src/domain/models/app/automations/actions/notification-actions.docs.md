# Notification Actions

> Notify people from a workflow: one notification per recipient, of a kind the app declares, sent where each recipient chose for that kind.

`notification/create` writes one notification per recipient, of a `kind` declared under the top-level `notifications`. Each recipient's preference for that kind decides whether it shows in the app or arrives by email.

```yaml
automations:
  - name: notify-mentions
    trigger:
      type: comment
      table: tickets
      filter: { mentionsOnly: true }
    actions:
      - name: notify
        type: notification
        operator: create
        props:
          kind: mention
          recipients: '{{trigger.mentions}}'
          source: { table: tickets, recordId: '{{trigger.record.id}}' }
          title: '{{trigger.comment.author.name}} mentioned you on {{trigger.record.title}}'
```

| Operator | Props                                             | Does                                                                          |
| -------- | ------------------------------------------------- | ----------------------------------------------------------------------------- |
| `create` | `kind`, `recipients`, `source?`, `title`, `body?` | Writes one notification per recipient and sends it as she chose               |
| `sms`    | `to`, `body`                                      | Texts each number of `to` through the operator's SMS gateway, under a ceiling |

<!-- sovrium:options NotificationActionSchema -->

`recipients` renders a list of user ids; an id naming nobody is skipped. `source` names the record by table and id only: no field of it is copied.

:::details What the digest preference does today

A recipient who chose a periodic digest gets nothing yet: the notification is neither listed nor emailed, and is removed after `notifications.retention.days`.

:::

## `sms`: a text message

```yaml
- name: textCustomer
  type: notification
  operator: sms
  props:
    to: '{{trigger.record.phone}}'
    body: 'Your order {{trigger.record.reference}} has shipped.'
```

`to` is one number or up to 10, each `+` and 8 to 15 digits. `body` is 1 to 1,600 characters. The output is `{ sent, ids }`, never the numbers.

The operator configures the gateway with `SMS_GATEWAY_URL`, `SMS_GATEWAY_FORMAT` (`json` or `twilio`), `SMS_GATEWAY_TOKEN`, `SMS_GATEWAY_USER` and `SMS_FROM`, and allows countries with `SMS_ALLOWED_COUNTRY_CODES` (`33,32` or `*`). See **Environment Variables: Storage, Email and Observability**.

:::details When an SMS step fails or sends nothing

- No gateway, or `SMS_ALLOWED_COUNTRY_CODES` unset, fails the step naming the variable. A recipient outside the list fails by its position.
- A malformed recipient is named by its position, never its number. Nothing is sent until every recipient passes.
- `SOVRIUM_AUTOMATION_SMS_PER_HOUR` (50) caps one automation's messages over 60 minutes. A step that would pass it sends none and fails.
- `retry` re-runs only when the gateway was never reached. A 3xx, a status outside 2xx or a timeout fails, saying how many went.
- An `http://` gateway with credentials refuses to start unless it is on this host.

:::
