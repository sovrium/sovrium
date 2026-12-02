# Data & State Actions

> Three families that move values rather than perform side effects: reshaping what has flowed through, remembering it between runs, and deciding whether the run continues.

## Data: transforms in flight

Each `data` operator reads earlier steps and produces a new value.

```yaml
- name: revenueByRegion
  type: data
  operator: aggregate
  props:
    input: '{{fetchOrders.result}}'
    function: sum # also average, min, max, count, collect
    field: amount
    groupBy: region
```

| Operator      | Props                                                                 | Does                                                                           |
| ------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `set`         | `value` or `fields`                                                   | Sets one value, or named fields, for later steps to read                       |
| `aggregate`   | `input`, `function`, `field?`, `groupBy?`                             | Reduces an array: sum, average, min, max, count or collect, optionally grouped |
| `sort`        | `input`, `field`, `direction?`                                        | Sorts an array by a field                                                      |
| `limit`       | `input`, `count`                                                      | Takes the first `count` items                                                  |
| `deduplicate` | `input`, `key`                                                        | Removes duplicate items by a key                                               |
| `merge`       | `left`, `right`, `joinKey?`, `rightKey?`, `by?`, `keep?`, `multiple?` | Merges two arrays: concatenated, joined on a key, or paired by position        |
| `split`       | `input`, `size`                                                       | Chunks an array into sub-arrays                                                |
| `compare`     | `left`, `right`, `key`                                                | Diffs two arrays into added, removed and unchanged                             |
| `lookup`      | `input`, `key`, `value`                                               | Finds the **first** item whose key field equals a value                        |
| `parseCsv`    | `csv`, `header?`, `delimiter?`, `maxBytes?`, `maxRows?`               | Reads CSV text into rows, every value kept as text                             |
| `splitOut`    | `input`, `field`, `as?`, `keep?`, `maxItems?`                         | Turns each item holding a list into one item per element                       |
| `lineItems`   | `fields`, `separator?`                                                | Zips parallel lists, or separated text, into one object per position           |

**Parsing & Joining Data** covers `parseXml`, `buildXml`, `parseCsv`, `splitOut`, `lineItems` and `merge`.

<!-- sovrium:options DataActionSchema -->

:::details Surprises in data operators

- `aggregate` needs `field` for sum, average, min and max; only `count` omits it.
- `lookup` returns the first matching item, not a keyed map.

:::

### `set` with named fields

`set` takes one template in `value`, read at `steps.<name>.value`, or named `fields`, read at `{{<name>.result.<field>}}`.

```yaml
- name: lead
  type: data
  operator: set
  props:
    fields:
      tier: '{{trigger.data.plan}}' # a lone reference keeps its type
      label: 'Lead from {{trigger.data.source}}' # text around it makes a string
      score: 42
      address:
        city: '{{trigger.data.city}}' # read as {{lead.result.address.city}}
```

:::details When `set` is refused

- `value` and `fields` together, or an empty `fields`.
- A field name that is not a letter or underscore followed by letters, digits and underscores, up to 64 characters. `result` is reserved.

:::

## State: a key-value store across runs

`state` keeps values between runs: counters, cursors, deduplication markers.

```yaml
- name: bumpCounter
  type: state
  operator: increment # atomic; a negative amount decrements
  props: { key: 'orders:{{trigger.data.record.region}}', namespace: metrics }
```

| Operator    | Props                                                            | Does                                           |
| ----------- | ---------------------------------------------------------------- | ---------------------------------------------- |
| `get`       | `key`, `namespace?`                                              | Reads a stored value                           |
| `set`       | `key`, `value`, `namespace?`, `ttl?`                             | Stores a value, optionally with a time to live |
| `increment` | `key`, `amount?`, `namespace?`                                   | Atomically adds an amount, defaulting to 1     |
| `delete`    | `key`, `namespace?`                                              | Removes a stored value                         |
| `list`      | `prefix?`, `namespace?`, `limit?`                                | Lists keys, optionally filtered by prefix      |
| `filterNew` | `input`, `key`, `cursor?`, `initial?`, `remember?`, `namespace?` | Keeps only the items not returned before       |

<!-- sovrium:options StateActionSchema -->

:::details When `namespace` or `ttl` is refused

| Property    | Format                                                          | Accepted                | Refused            |
| ----------- | --------------------------------------------------------------- | ----------------------- | ------------------ |
| `namespace` | Lowercase kebab-case, starting with a letter                    | `metrics`, `sync-state` | `Metrics`, `my_ns` |
| `ttl`       | A number followed by `ms`, `s`, `m`, `h`, `d` or `y` (365 days) | `30s`, `24h`, `1y`      | `1 hour`, `3600`   |

:::

### `filterNew`: only what appeared since the last run

For an API with no webhook, poll on a `cron` trigger and keep only the new items. `filterNew` keeps the items whose `key` it has not returned before.

```yaml
- name: newTransactions
  type: state
  operator: filterNew
  props:
    input: '{{steps.fetch.body.transactions}}'
    key: transaction_id
    cursor: { field: settled_at, stateKey: bank-last-settled } # store the highest value seen
    namespace: bank
```

The output is `items`, in arrival order, and `count`. The first run returns nothing and remembers what is there (`initial: skip`); set `initial: emit` to return it.

:::details When an item is dropped or returned again

- An item whose key was returned before is dropped, even if other fields changed.
- With `cursor`, items at or below the stored value are dropped.
- Only `remember` keys are kept (1,000, most recent first). Set it above the API's largest page.
- Memory is per automation, step name and `namespace`.

:::

## Filter: gating the run

`filter/continue` decides whether the run goes on. Use it to narrow a trigger that cannot narrow itself, such as an auth trigger.

```yaml
- name: onlyPaid
  type: filter
  operator: continue
  props:
    condition:
      conditions:
        - field: '{{trigger.data.record.status}}'
          operator: equals
          value: paid
    onFalse: stop # or skip: move to the next action
```

When both outcomes must do something, use a `path` branch.

<!-- sovrium:options FilterContinueActionSchema -->
