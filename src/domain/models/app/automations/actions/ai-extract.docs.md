# AI Extraction

> Pull a structured object, matching a JSON Schema you write, out of unstructured text such as an email or an invoice's text, in one AI step.

Use when the person asks: "read the total and vendor off each supplier invoice", "pull the order lines out of the email", "fill the record from the text of the PDF".

## Operation

No operation ships for this yet: edit the config below.

## Config

Turn a PDF into text first with a file action (see **File Actions**).

```yaml
automations:
  - name: parse-invoice
    trigger: { type: webhook, method: POST }
    actions:
      - name: parseInvoice
        type: ai
        operator: extract
        props:
          input: '{{trigger.data.body.text}}'
          schema: # full JSON Schema: type object, properties
            type: object
            properties:
              total: { type: number }
              due_date: { type: string }
              vendor: { type: string }
              lines:
                type: array
                items:
                  type: object
                  properties: { label: { type: string }, amount: { type: number } }
            required: [total, vendor]
```

## Constraints

- The output is the object itself: `{{steps.parseInvoice.total}}`, and `{{steps.parseInvoice.lines}}` for a `loop/each`.
- It is always asked with temperature 0 (with none on a model that refuses one), so the same text gives the same object.
- `schema` must be full JSON Schema (`type: object`, `properties`). A bare property map is not.
- A reply that is not a JSON object fails with `parse_error`; no half-extracted field reaches a later step. A `retry` policy asks again.
- The answer budget is 128 tokens plus 64 per declared property (the `items` properties for a list), at most 4096. A very wide schema can run out of it: split the extraction in two steps.
- The provider, the failure codes and the retries are those of **AI Actions**.

## Prove it live

Send `{ "text": "Invoice from Acme, total 120 EUR, due 2026-12-31" }` to the webhook: the run shows `parseInvoice` answering `{ total: 120, vendor: "Acme", due_date: "2026-12-31" }`.
