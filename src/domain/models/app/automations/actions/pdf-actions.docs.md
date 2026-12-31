# PDF Actions

> Merge PDFs you already have, or chosen pages of them, into one file, inside Sovrium with no external engine, and the file references every PDF step reads.

Use when the person asks: "put the cover, the signed contract and our terms into one client file", "join all the month's invoices into one PDF", "keep only the first three pages of the contract in the bundle".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: clients
    fields:
      [
        { id: 1, name: reference, type: single-line-text },
        { id: 2, name: cover, type: single-attachment },
        { id: 3, name: signed_contract, type: single-attachment },
        { id: 4, name: client_file, type: single-attachment },
      ]
automations:
  - name: client-file
    trigger: { type: manual, requiredRole: admin } # started on one client
    actions:
      - name: buildClientFile
        type: pdf
        operator: merge
        props:
          inputs:
            - { record: { table: clients, id: '{{trigger.data.id}}', field: cover } }
            - file:
                { record: { table: clients, id: '{{trigger.data.id}}', field: signed_contract } }
              pages: '1-3'
          output:
            filename: 'client-file-{{trigger.data.reference}}.pdf'
            attachTo: { table: clients, record: '{{trigger.data.id}}', field: client_file }
```

<!-- sovrium:options PdfActionSchema -->

The `pdf` family also splits and rearranges pages (**Split & Rearrange PDF Pages**), marks them (**Watermarks, Stamps & Page Numbers**), and fills, reads or builds PDFs (**PDF Forms, Inspection & Pictures**). To generate one from a template, use `document/generatePdf` (**Document Actions**). The output follows **Generated File Output**: temporary, or attached to a record.

## Constraints on inputs

- Each input, and every `file`, is a file reference: `'<key>'` (a storage key), `{ key, bucket }`, `{ step: <name> }` (the file a previous step produced), `{ asset: <path> }` (a private file declared in `assets`), `{ record: { table, id, field, index? } }` (`index` defaults to `0`), or `{ url }` (fetched over the network; private-network addresses refused).
- `{ file, pages }` takes only some pages. `pages` lists 1-based pages and ranges in order: `'3'`, `'1-3'`, `'5-'`, `'3,1-2'`.
- `inputs` and `pages` may each be one template, so the files a loop produced merge into one.
- A file over 100 MiB, more than 100 inputs, or a merge past `RENDERER_MAX_PAGES` or `RENDERER_MAX_OUTPUT_BYTES` fails, naming the limit. Nothing is written.
- A file that is not a PDF fails, naming its position. A page beyond the end fails, naming the range and the page count.
- Password-protected PDFs are not opened; `inspect` reports them.
- A run nobody started attaches only what qualifies, as for **Generated File Output**: a literal asset, or the same record's attachment read by no more people.

## Prove it live

Run it with a client's `id`: `client_file` holds one PDF whose page count is the cover's plus 3, and the run history shows the `key` and `pages`.
