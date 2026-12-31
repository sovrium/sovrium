# Overdue invoice reminder

> Every weekday morning, email each client whose invoice is past due and unpaid.

Use when the person asks: "send a reminder email when an invoice is overdue", "chase late payers".

## What it means

An invoice is a record of `invoices`. Overdue: `status` is `Sent` and `due_on` is past. A daily automation emails each one's `client_email`.

## Config

```yaml
tables:
  - name: invoices
    fields:
      - { id: 1, name: number, type: single-line-text }
      - { id: 2, name: client_email, type: email }
      - { id: 3, name: due_on, type: date }
      - { id: 4, name: status, type: single-select, options: [Sent, Paid] }
automations:
  - name: overdue-invoice-reminder
    trigger: { type: cron, expression: '0 9 * * 1-5', timezone: Europe/Paris }
    actions:
      - name: overdue
        type: record
        operator: list
        props:
          table: invoices
          filter:
            conditions:
              - { field: status, operator: equals, value: Sent }
              - { field: due_on, operator: lessThan, value: '{{today "Europe/Paris"}}' }
      - name: eachInvoice
        type: loop
        operator: each
        props:
          items: '{{overdue.records}}'
          actions:
            - name: remind
              type: email
              operator: send
              props:
                to: '{{loop.item.client_email}}'
                subject: 'Invoice {{loop.item.number}} is overdue'
                body: 'It was due on {{loop.item.due_on}}.'
```

## Engine features

- **Webhook & Cron Triggers**: `cron`.
- **Record Actions**: `list` with a filter.
- **Flow Control Actions**: `loop`.
- **Email & Notification Actions**: mail leaves once `SMTP_HOST` is set.

## Prove it live

`sovrium automations test overdue-invoice-reminder --input run.json` (`run.json`: `{"trigger":{}}`) sends one email per overdue invoice.

## When they say it's wrong

- "It chased a client who paid": set that invoice's `status` to `Paid`.
- "Once a week is enough": `expression: '0 9 * * 1'`.
