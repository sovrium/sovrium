# Email me on a new order

> Send the owner an email each time a new record arrives, such as an order.

Use when the person asks: "send me an email when a new order comes in", "notify me of every new request", "alert the team when someone books".

## What it means

"A new order" is a record created in `orders`, whichever way it arrives: the console, a form, an import or the API. A record trigger on `create` starts an automation that sends one email to a fixed address.

## Config

```yaml
tables:
  - name: orders
    fields:
      - { id: 1, name: reference, type: single-line-text, required: true }
      - { id: 2, name: customer_email, type: email }
      - { id: 3, name: amount, type: currency, currency: EUR }
automations:
  - name: email-me-on-new-order
    trigger: { type: record, table: orders, events: [create] }
    actions:
      - name: tellOwner
        type: email
        operator: send
        props:
          to: owner@riverside.example # a literal address, or $env.OWNER_EMAIL
          replyTo: '{{trigger.data.record.customer_email}}'
          subject: 'New order {{trigger.data.record.reference}}'
          body: 'Amount: {{trigger.data.record.amount}} EUR.'
```

## Engine features

- **Record & Comment Triggers**: `events: [create]`.
- **Email & Notification Actions**: `to`, `replyTo`, `subject`, `body`; mail leaves once the operator sets `SMTP_HOST`.
- **Template Helpers** (`automations/template-helpers`): `{{trigger.data.record.<field>}}`.

## Prove it live

`sovrium automations test email-me-on-new-order --input run.json`, with an order under `trigger.record` in `run.json`, sends one email naming its reference.

## When they say it's wrong

- "Only big orders": add `condition: { conditions: [{ field: '{{trigger.data.record.amount}}', operator: greaterThan, value: 500 }] }` to the trigger.
- "Seed data sent nothing": `sovrium seed` starts no automation, on purpose.
- "Send it to the customer instead": `to: '{{trigger.data.record.customer_email}}'`.
