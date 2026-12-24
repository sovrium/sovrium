# Upgrade to 0.48: automation and data behaviour

> What Sovrium 0.48 changes in automation retries, webhook bodies, formulas, rich text, dates, uploads, agent budgets, record ids and relative-date filters without any config change.

Use when the person asks: "since 0.48 my webhook sends a number instead of text", "my rich text lost its classes", "my formula is hidden from members", "new record ids look different on SQLite".

## Operation

No operation ships for this yet: change the config where the behaviour is not what you mean.

```yaml
automations:
  - name: push-order
    trigger: { type: manual }
    actions:
      - name: send
        type: http
        operator: post
        props:
          url: https://example.com/orders
          body: { total: '{{trim $trigger.total}}' } # a helper around the value keeps it text
```

## Upgrading from 0.47 to 0.48: automations

- Every automation retry and webhook redelivery waits a random share of one, two, four… up to sixty seconds. A `429` or `503` carrying `Retry-After` waits exactly that long instead, at most one hour for a webhook delivery.
- In an object `body` of an `http` step or `webhook/send`, a value that is exactly one template now keeps its type outside a loop too: a number, a boolean, `null`, a list, an object, a date as ISO 8601 text. 0.47 sent each as text (`"62.4"`, `"true"`, `"[object Object]"`). A text field stays text. To send a number as text, put text or a helper around it: `'{{trim steps.order.id}}'`. See **HTTP & Webhook Actions**.
- A `browser/run` or `browser/agent` step shows `***` in its page address, trace and error in place of a secret variable's value of six characters or more, as written or encoded. A later step reading `{{steps.<action>.url}}` reads `***` too: read the value from its variable.

## Upgrading from 0.47 to 0.48: values

- A formula built from a field a role may not read is hidden from that role. Give the field's `read` rule the role if it should see the formula.
- Rich text is served cleaned on every read, without `class` or `id`. Style the element around the field instead.
- A `date` or `datetime` default of `$now`, `today` or a date now applies to existing tables. Records an earlier version stored with the literal text keep it: filter on that text and fix them.
- A form `duration` must be whole minutes, and a `time` must be `HH:MM`.
- An uploaded PDF, image, Office file or archive is checked against its content. Save a mislabelled file again in its real format.
- An agent's daily token budget is kept in the database and checked before every model call.
- On SQLite, a new record of a table keyed by `uuid` or `text` gets an 8-4-4-4-12 id. Stored ids keep their form, and a table created before 0.48 keeps 32 hex characters until a config change rebuilds it.
- Relative dates (`$today`, `$now-1h`) in view, count, rollup and lookup filters now resolve when the rows are read. On PostgreSQL an app with such a filter now starts. A value that only looks like one (`$today+1m`) is warned about, and refused from 0.51.
- A redirect `to` or a short link destination may end in a fragment (`/#questions`). The query and campaign parameters go before it.

## Prove it live

Run the automation from the run history: the request it sent shows `total` as text in quotes.
