# Data & State Actions

> Three families that move values rather than perform side effects: reshaping what has flowed through, remembering it between runs, and deciding whether the run continues.

Use when the person asks: "total the orders per region", "keep only the paid orders", "take the ten biggest", "build the lead's fields before creating it".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: paid-orders
    trigger: { type: webhook, method: POST }
    actions:
      - name: onlyPaid
        type: filter
        operator: continue
        props:
          condition:
            {
              conditions:
                [{ field: '{{trigger.data.body.status}}', operator: equals, value: paid }],
            }
          onFalse: stop # default; skip moves to the next action
      - name: revenueByRegion
        type: data
        operator: aggregate
        props:
          { input: '{{trigger.data.body.orders}}', function: sum, field: amount, groupBy: region }
      - name: lead
        type: data
        operator: set
        props:
          fields:
            tier: '{{trigger.data.body.plan}}' # a lone reference keeps its type
            label: 'Lead from {{trigger.data.body.source}}' # text around it makes a string
            address: { city: '{{trigger.data.body.city}}' } # read as {{lead.result.address.city}}
```

<!-- sovrium:options DataActionSchema -->

<!-- sovrium:options FilterContinueActionSchema -->

## Constraints on data operators

- `set` takes one template in `value`, read at `steps.<name>.value`, or named `fields`, read at `{{<name>.result.<field>}}`. Refused: `value` and `fields` together, an empty `fields`, a field name that is not a letter or underscore followed by letters, digits and underscores, up to 64 characters. `result` is reserved.
- `aggregate` (`input`, `function`, `field`, `groupBy`) reduces an array: `sum`, `average`, `min`, `max`, `count` or `collect`, optionally grouped. It needs `field` for sum, average, min and max; only `count` omits it.
- `sort` (`input`, `field`, `direction`) sorts an array by a field. `limit` (`input`, `count`) takes the first `count` items. `deduplicate` (`input`, `key`) removes duplicates by a key. `split` (`input`, `size`) chunks an array into sub-arrays.
- `compare` (`left`, `right`, `key`) diffs two arrays into added, removed and unchanged.
- `lookup` (`input`, `key`, `value`) returns the **first** item whose key field equals a value, not a keyed map.
- `merge`, `parseCsv`, `splitOut`, `lineItems`, `parseXml` and `buildXml`: **Parsing & Joining Data**. Remembering values between runs: **State Actions**.

## Constraints on `filter/continue`

- It decides whether the run goes on: use it to narrow a trigger that cannot narrow itself, such as an auth trigger.
- `onFalse: stop` (the default) ends the run as `skipped`; `skip` only skips this step and moves to the next action.
- When both outcomes must do something, use a `path` branch (**Flow Control Actions**).

## Prove it live

`sovrium automations test paid-orders --input run.json` with `{ "trigger": { "body": { "status": "paid", "orders": [{ "region": "north", "amount": 10 }, { "region": "north", "amount": 5 }] } } }` totals `north` at 15; with `"status": "draft"` the run ends `skipped`.
