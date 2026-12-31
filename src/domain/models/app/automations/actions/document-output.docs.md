# Generated File Output

> Decide where a generated document goes: a temporary file for the next step, a key in a bucket, or a record's attachment field, and what happens when a file is already there.

Use when the person asks: "save the generated PDF on the client record", "keep last month's export instead of overwriting it", "email the PDF the previous step made", "don't regenerate the quote if it exists".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: quotes
    fields:
      [
        { id: 1, name: reference, type: single-line-text },
        { id: 2, name: document, type: single-attachment },
      ]
automations:
  - name: quote-pdf
    trigger: { type: record, table: quotes, events: [create] }
    actions:
      - name: renderQuote
        type: document
        operator: generatePdf
        props:
          template: { inline: '<h1>Quote {{quote.reference}}</h1>' }
          data: { quote: '{{trigger.data}}' }
          output:
            filename: 'quote-{{trigger.data.reference}}.pdf'
            ifExists: suffix # quote-1.pdf, quote-2.pdf…
            attachTo: { table: quotes, record: '{{trigger.data.id}}', field: document }
```

A later step reads the file as `{ step: renderQuote }`.

## Constraints

- `output` is required on every `document` operator: `{ filename, bucket?, key?, ifExists?, attachTo? }`. The step returns `{ key, filename, contentType, size, pages?, width?, height? }`.
- Without `attachTo`, the file is temporary under `tmp/automations/`, swept after `STORAGE_TEMP_CLEANUP_AFTER` (24 hours).
- With `attachTo: { table, record, field, mode? }`, it is written into that attachment field, under the field's own rules. `mode: replace` deletes the replaced file unless another record still names it, or the person who started the run may not delete it.
- `bucket` without `attachTo`, or a `bucket` other than the field's, is refused by `validate`.
- `ifExists`: `overwrite` (default), `suffix` (`name-1.ext` up to `name-1000.ext`), `skip` or `fail`. `overwrite` and `skip` only take a file the same automation generated; a renamed automation no longer owns its old files.
- In a run started by hand, `attachTo` is her write: a record she may not change fails with `Resource not found`, and only a file this run generated is overwritten.
- A run nobody started attaches only files built from what the run brought in, a literal asset, or the target record's own attachments.

## Prove it live

Create two quotes with the same reference: the second record's `document` holds `quote-<reference>-1.pdf`, and the run history shows its `key` and `size`.
