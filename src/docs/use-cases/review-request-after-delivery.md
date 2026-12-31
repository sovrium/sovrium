# Review request after delivery

> Two days after an order is marked delivered, email the customer to ask how it went.

Use when the person asks: "two days after delivery, ask the client for a review", "follow up with customers after shipping".

## What it means

"Marked delivered" is the moment `status` becomes `Delivered`. A record trigger watches that change, a `delay` step waits two days, then an email goes to `customer_email`.

## Config

```yaml
tables:
  - name: orders
    fields:
      - { id: 1, name: reference, type: single-line-text, required: true }
      - { id: 2, name: customer_email, type: email }
      - { id: 3, name: status, type: single-select, options: [New, Shipped, Delivered] }
automations:
  - name: review-request
    trigger:
      type: record
      table: orders
      events: [update]
      watchFields: [status] # only when status changed
      condition:
        conditions:
          [{ field: '{{trigger.data.record.status}}', operator: equals, value: Delivered }]
    actions:
      - { name: wait, type: delay, operator: wait, props: { duration: 2d } }
      - name: ask
        type: email
        operator: send
        props:
          to: '{{trigger.data.record.customer_email}}'
          subject: 'How was order {{trigger.data.record.reference}}?'
          body: 'Reply to this email to tell us how it went.'
```

## Engine features

- **Record & Comment Triggers**: `watchFields` and `condition`.
- **Approval & Delay Actions**: `delay/wait`, parked and resumed even after a restart.
- **Email & Notification Actions**: the email step.

## Prove it live

`sovrium automations test review-request --input run.json`, with an order whose `status` is `Delivered` under `trigger.record`, ends `waiting-delay`.

## When they say it's wrong

- "Send it at 10:00": compute the instant with **Date Actions**, then wait with `until`.
- "It was sent twice": the order went Delivered twice; add `{ field: '{{trigger.data.previousRecord.status}}', operator: notEquals, value: Delivered }`.
