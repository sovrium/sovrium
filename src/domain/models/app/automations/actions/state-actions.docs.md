# State Actions

> Keep values between runs (counters, cursors, deduplication markers), and poll an API with no webhook for only the items that appeared since the last run.

Use when the person asks: "count the orders per region across runs", "check the bank every 15 minutes and only handle the new transactions", "remember where the last sync stopped".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: bank-poll
    trigger: { type: cron, expression: 'every 15 minutes' }
    actions:
      - {
          name: fetch,
          type: http,
          operator: get,
          props: { url: 'https://bank.example/api/transactions' },
        }
      - name: newTransactions
        type: state
        operator: filterNew
        props:
          input: '{{fetch.body.transactions}}'
          key: transaction_id
          cursor: { field: settled_at, stateKey: bank-last-settled } # store the highest value seen
          namespace: bank
      - name: bumpCounter
        type: state
        operator: increment # atomic; a negative amount decrements
        props: { key: 'polls:{{newTransactions.count}}', namespace: metrics }
```

<!-- sovrium:options StateActionSchema -->

## Constraints on the store

- `get` (`key`, `namespace`) reads a stored value. `set` (`key`, `value`, `namespace`, `ttl`) stores one, optionally with a time to live. `increment` (`key`, `amount`, `namespace`) atomically adds an amount, defaulting to 1. `delete` (`key`, `namespace`) removes one. `list` (`prefix`, `namespace`, `limit`) lists keys, optionally filtered by prefix.
- `namespace` is lowercase kebab-case starting with a letter: `metrics`, `sync-state`. Refused: `Metrics`, `my_ns`.
- In an app serving customer organisations, a value is kept per organisation: a run reads what runs of its own stored.
- `ttl` is a number followed by `ms`, `s`, `m`, `h`, `d` or `y` (365 days): `30s`, `24h`, `1y`. Refused: `1 hour`, `3600`.

## Constraints on `filterNew`

- It takes `input`, `key`, and optionally `cursor`, `initial`, `remember` and `namespace`, and keeps the items whose `key` it has not returned before. Poll on a `cron` trigger for an API with no webhook.
- The output is `items`, in arrival order, and `count`.
- The first run returns nothing and remembers what is there (`initial: skip`); set `initial: emit` to return it.
- An item whose key was returned before is dropped, even if other fields changed. With `cursor`, items at or below the stored value are dropped.
- Only `remember` keys are kept (1,000, most recent first). Set it above the API's largest page.
- Memory is per automation, step name and `namespace`.

## Prove it live

`sovrium automations test bank-poll --step newTransactions --input run.json`, with the transactions under `steps.fetch.body.transactions`, returns `count: 0` the first time (`initial: skip`) and again on the same list; add one new `transaction_id` and it returns that one item, `count: 1`.
