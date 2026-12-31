# Watermarks, Stamps & Page Numbers

> Draw a translucent watermark across a PDF's pages, or place text, a picture or page numbers at a precise spot, inside Sovrium with no external engine.

Use when the person asks: "write DRAFT across the quote", "add page numbers from page 2", "put our logo in the top right corner of every page", "stamp PAID on the invoice".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
buckets: [{ name: reports }]
automations:
  - name: finish-report
    trigger: { type: manual, requiredRole: admin }
    actions:
      - name: draftMark
        type: pdf
        operator: watermark # centred at 45 degrees by default
        props:
          {
            file: { key: '{{trigger.data.report}}', bucket: reports },
            text: DRAFT,
            opacity: 0.2,
            output: { filename: draft.pdf },
          }
      - name: numberPages
        type: pdf
        operator: stamp
        props:
          file: { step: draftMark }
          pageNumbers: { format: 'Page {n} of {total}', startAt: 1 }
          pages: '2-'
          output: { filename: report.pdf }
```

Which files a step may read: **PDF Actions**. Where the result goes: **Generated File Output**.

## Constraints

- `watermark` takes `text` or `image`, with `opacity`, `angle`, `position`, `fontSize`, `color`, `width` and `pages`.
- `stamp` takes `text`, `image` or `pageNumbers`, at one of nine `position` anchors or `at: { x, y }` in points from the top-left, with `margin`, `fontSize`, `color`, `opacity`, `angle`, `width` and `pages`.
- `{n}` and `{total}` take single braces and are read only inside `format`.
- Text uses Helvetica: a character it cannot draw (Chinese, Arabic, emoji) fails the step, naming it.
- `image` takes a PNG or a JPEG. A PNG above 50 million pixels fails the step, naming its size: resize it first. A stamped image is a picture, not a cryptographic signature.
- From code, an agent or MCP: an `opacity` above 1, a negative `margin`, a number given as text, an unknown `position`, or a missing `output` fails, naming the setting.

## Prove it live

Run it on a 5-page report: `report.pdf` reads DRAFT across every page, and pages 2 to 5 end with "Page 2 of 5" to "Page 5 of 5".
