# Parsing & Joining Data

> Read XML and CSV, write XML, flatten lists and join two lists on a key, within limits that keep untrusted input safe.

Use when the person asks: "read the supplier's XML order", "import the CSV export they email us", "add the customer's name to each order".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: supplier-order
    trigger: { type: webhook, method: POST }
    actions:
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
            '@number': 'INV-{{readOrder.result.order.@id}}'
            line: '{{readOrder.result.order.item}}'
      - name: rows
        type: data
        operator: parseCsv
        props: { csv: '{{trigger.data.body.export}}', delimiter: ';' } # ',', ';', tab or '|'
      - name: withCustomer
        type: data
        operator: merge
        props: { left: '{{rows.result}}', right: '{{trigger.data.body.customers}}', joinKey: id }
```

## Constraints on XML

- `parseXml` reads `xml` into data at `{{<step>.result}}`: an element is a key, a repeated element a list, an attribute `@id`, mixed text `#text`. `arrayPaths` lists paths always read as lists, so one line reads like ten.
- `buildXml` writes `value` under `root` the same way, escaping every value; `declaration` (default `true`) adds the XML declaration.
- Refused: any DOCTYPE (no entity is ever expanded or fetched), more than `maxBytes` (1 MiB by default, 10 MiB at most); nesting deeper than 100; more than 100,000 elements and attributes; a document that is not well formed; a control character below U+0020 other than tab and line breaks, named by its code point; an element named `__proto__`, `constructor` or `toString`.
- `buildXml` refuses a key that is not an XML name, or a value with a forbidden control character.
- `01234` stays text, never a number. A namespace prefix stays in the name (`inv:line`).

## Constraints on CSV and lists

- `parseCsv` returns `{ result, count, columns }`: one object per row keyed by the header, or lists of values with `header: false`. Every value stays text, so `040` keeps its zero.
- `parseCsv` refuses text over `maxBytes` (1 MiB, 10 MiB at most), more than `maxRows` (10,000, 100,000 at most), a row over 1,000 values or longer than the header, an unclosed quote, an empty or repeated header, a header named `__proto__`, `constructor` or `prototype`, a forbidden control character.
- `splitOut` (`input`, `field`, and `as`, `keep` such as `{ field: tags, as: tag, keep: [sku] }`) makes one item per element of the list at `field`; more than `maxItems` (10,000, 100,000 at most) is refused. An absent field or empty list yields nothing.
- `lineItems` zips parallel lists, or text split on `separator`, into one object per position; more than 10,000 positions is refused.
- Every output is held to `SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES`. A refusal names the row, item or bound, never the value.

## Constraints on `merge`

- Without a key, `merge` appends `left` and `right`. With `joinKey`, each left record takes the fields of the first right record matching it; `rightKey` if the right list names it differently. On a field both hold, the right value wins.
- `keep`: `left`, `matches` (pairs only) or `all` (also unmatched right records). `multiple: all` makes one record per matching pair. `by: position` pairs records at the same place.
- Values compare as they are: `1` never matches `"1"`. A null or empty key matches nothing.
- Refused at validation: `by: position` beside `joinKey`; `keep`, `rightKey` or `multiple` with nothing to join on. A non-record under `by: position` fails the step, naming its list and position.

## Prove it live

`sovrium automations test supplier-order --input run.json` with a two-row CSV in `export` shows `rows` with `count: 2`; a DOCTYPE fails `readOrder`.
