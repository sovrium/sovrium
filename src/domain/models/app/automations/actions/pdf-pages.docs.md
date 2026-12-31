# Split & Rearrange PDF Pages

> Cut one PDF into several files, or delete, extract, reorder or rotate its pages, inside Sovrium with no external engine.

Use when the person asks: "split the scanned bundle into one statement every two pages", "remove the blank last page", "put the summary page first", "rotate the landscape pages".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
buckets: [{ name: library }]
automations:
  - name: split-statements
    trigger: { type: manual, requiredRole: admin }
    actions:
      - name: splitStatements
        type: pdf
        operator: split # output { files, count }
        props:
          file: { key: '{{trigger.data.bundle}}', bucket: library }
          every: 2
          output: { filename: 'statement-{n}.pdf' } # {n}: the part number
      - name: summaryFirst
        type: pdf
        operator: pages
        props:
          file: { key: '{{trigger.data.report}}', bucket: library }
          operation: reorder
          pages: '3,1-2' # each page named exactly once
          output: { filename: report.pdf }
```

Which files a step may read, and the page list grammar: **PDF Actions**. Where the result goes: **Generated File Output**.

## Constraints

- `split` writes one file per `ranges` item, per `every` pages, or, with neither, per page, and returns `{ files, count }`. `{n}` in the output name is the part number.
- `pages` takes an `operation`: `delete` (one page must stay), `extract`, `reorder` (each page named exactly once) or `rotate` by `angle` 90, 180 or 270, added to the current rotation.
- `pages` lists 1-based pages and ranges in order: `'3'`, `'1-3'`, `'5-'`, `'3,1-2'`. A page beyond the end fails, naming the range and the page count.
- A file over 100 MiB, or a file that is not a PDF, fails; nothing is written. Password-protected PDFs are not opened.
- From code, an agent or MCP: an `angle` other than 90, 180 or 270, a number given as text, or a missing `output` fails, naming the setting.

## Prove it live

Run it on a 6-page bundle: `splitStatements` shows `count: 3` and three `files`, `statement-1.pdf` to `statement-3.pdf`.
