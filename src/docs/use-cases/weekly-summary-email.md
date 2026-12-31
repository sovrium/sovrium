# Weekly summary email

> Every Monday morning, email the owner the number and total of last week's orders.

Use when the person asks: "send me a summary of the week's sales every Monday", "a weekly report by email".

## What it means

A `cron` schedule runs every Monday. An `aggregate` step counts and sums the last seven days of orders; an email sends both figures.

## Config

```yaml
tables:
  - name: orders
    fields:
      - { id: 1, name: reference, type: single-line-text }
      - { id: 2, name: amount, type: currency, currency: EUR }
      - { id: 3, name: ordered_at, type: datetime }
automations:
  - name: weekly-summary
    trigger: { type: cron, expression: '0 8 * * 1', timezone: Europe/Paris }
    actions:
      - { name: since, type: date, operator: subtract, props: { input: '{{now}}', days: 7 } }
      - name: totals
        type: record
        operator: aggregate
        props:
          table: orders
          filter:
            conditions:
              [{ field: ordered_at, operator: greaterThanOrEqual, value: '{{since.instant}}' }]
          aggregations: [{ field: amount, op: count }, { field: amount, op: sum }]
      - name: send
        type: email
        operator: send
        props:
          to: owner@riverside.example
          subject: 'Last week: {{totals.rows.0.amount_count}} orders'
          body: 'Total: {{formatCurrency (default totals.rows.0.amount_sum 0) "EUR" "en-GB"}}.'
```

## Engine features

- **Webhook & Cron Triggers**: `cron` with a time zone.
- **Date Actions**: `subtract`.
- **Record Actions**: `aggregate` (figures named `<field>_<op>`).
- **Template Helpers**: `formatCurrency`, `default`.

## Prove it live

`sovrium automations test weekly-summary --input run.json` (`run.json`: `{"trigger":{}}`) sends one email with the count and the total.

## When they say it's wrong

- "The total is empty in a quiet week": keep `default ... 0`; a sum over no order is empty.
- "Every day instead": `expression: '0 8 * * *'` and `days: 1`.
