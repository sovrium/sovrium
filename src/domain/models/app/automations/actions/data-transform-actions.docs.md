# Parsing & Joining Data

> Reading XML and CSV into data, writing XML, flattening lists, and joining two lists on a key, with the limits that keep untrusted input safe.

These `data` operators read text a stranger may have written, so each one refuses what it cannot read safely, naming the row or the bound and never the value.

```yaml
- name: readOrder
  type: data
  operator: parseXml
  props: { xml: '{{trigger.data.body.xml}}', arrayPaths: [order.item] }
- name: writeInvoice
  type: data
  operator: buildXml
  props:
    root: invoice
    value:
      { '@number': 'INV-{{readOrder.result.order.@id}}', line: '{{readOrder.result.order.item}}' }
```

## XML: `parseXml` and `buildXml`

`parseXml` reads `xml` into data at `{{<step>.result}}`. An element is a key, a repeated element a list, an attribute `@id`, and mixed text `#text`. `arrayPaths` lists paths always read as lists, so one order line reads like ten.

`buildXml` writes `value` under `root` with the same conventions, escaping every value. `declaration` (default `true`) adds the XML declaration.

:::details What XML refuses

- Any DOCTYPE. No entity is ever expanded or fetched.
- More than `maxBytes` (1 MiB by default, 10 MiB at most), nesting deeper than 100, or more than 100,000 elements and attributes.
- A document that is not well formed, or a control character below U+0020 other than tab and line breaks, named by its code point.
- An element named `__proto__`, `constructor` or `toString`.
- In `buildXml`, a key that is not an XML name, or a value with a forbidden control character.
- Text stays text: `01234` is never a number. A namespace prefix stays in the name (`inv:line`).

:::

## CSV and lists

`parseCsv` reads `csv` and returns `{ result, count, columns }`: one object per row keyed by the header, or lists of values with `header: false`. Every value stays text, so `040` keeps its zero.

```yaml
- name: rows
  type: data
  operator: parseCsv
  props: { csv: '{{trigger.data.body.export}}', delimiter: ';' } # ',', ';', tab or '|'
- name: perTag
  type: data
  operator: splitOut
  props: { input: '{{rows.result}}', field: tags, as: tag, keep: [sku] }
```

`splitOut` makes one item per element of the list at `field`. `lineItems` zips parallel lists, or text split on `separator`, into one object per position.

:::details What CSV and lists refuse

- `parseCsv`: text over `maxBytes` (1 MiB, 10 MiB at most), more than `maxRows` (10,000, 100,000 at most), a row over 1,000 values or longer than the header, an unclosed quote, an empty or repeated header, a header named `__proto__`, `constructor` or `prototype`, a forbidden control character.
- `splitOut`: more than `maxItems` items (10,000, 100,000 at most). An absent field or empty list yields nothing.
- `lineItems`: more than 10,000 positions.
- Every output is held to `SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES`; the step names the row or item where it would pass.

:::

## Joining lists: `merge`

`merge` reads `left` and `right`. Without a key it appends them. With `joinKey`, each left record takes the fields of the first right record that matches.

```yaml
- name: ordersWithCustomer
  type: data
  operator: merge
  props:
    left: '{{orders.records}}'
    right: '{{customers.records}}'
    joinKey: customerId
    rightKey: id # when the right list names the field differently
    keep: left # matches: pairs only; all: also unmatched right records
```

`multiple: all` makes one record per matching pair. `by: position` pairs records at the same place. When both hold a field, the right value wins.

:::details When a merge refuses or matches nothing

- Values compare as they are: `1` never matches `"1"`. A null or empty key matches nothing.
- `by: position` beside `joinKey`, or `keep`, `rightKey` or `multiple` with nothing to join on, is refused at validation.
- A non-record under `by: position` fails the step, naming its list and position.

:::
