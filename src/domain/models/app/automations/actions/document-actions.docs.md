# Document Actions

> Generate a PDF, an image, a Word document or a workbook from a template filled with your data, a workbook from rows, or convert a file to PDF, and write it to temporary storage or a record's attachment field.

`document` steps render a template with the run's data into a PDF, an image, a Word document or a workbook, and store it for the next step, an email or a record.

```yaml
- name: renderInvoice
  type: document
  operator: generatePdf
  props:
    template: { asset: templates/invoice.html }
    data:
      invoice: '{{trigger.data}}'
      lines: '{{steps.fetchLines.result}}'
    pageSize: A4
    margins: { top: 20mm, right: 15mm, bottom: 20mm, left: 15mm }
    footer: { inline: '<div style="font-size:9px">Page {{pageNumber}} of {{totalPages}}</div>' }
    output:
      filename: 'invoice-{{trigger.data.number}}.pdf'
      attachTo: { table: invoices, record: '{{trigger.data.id}}', field: pdf }
```

| Operator        | Props                                                                                                                                  | Does                                                                          |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `generatePdf`   | `template`, `data?`, `pageSize?`, `orientation?`, `margins?`, `header?`, `footer?`, `locale?`, `allowRemoteAssets?`, `output`          | Renders an HTML template to a paginated PDF                                   |
| `generateImage` | `template`, `templateType?`, `data?`, `format?`, `quality?`, `width?`, `height?`, `preset?`, `locale?`, `allowRemoteAssets?`, `output` | Renders an SVG or HTML template to an image                                   |
| `generateDocx`  | `template`, `data?`, `locale?`, `output`                                                                                               | Fills a Word (`.docx`) template                                               |
| `generateXlsx`  | `template?`, `data?` or `sheets?`, `columns?`, `sheetName?`, `locale?`, `output`                                                       | Writes a workbook from rows, or fills a workbook template                     |
| `convert`       | `input`, `inputType?`, `output`                                                                                                        | Converts a Word, Excel, PowerPoint, OpenDocument, HTML or image file to a PDF |

<!-- sovrium:options DocumentActionSchema -->

**Word, Workbooks & Conversion** covers `generateDocx`, `generateXlsx` and `convert`.

## Templates and data

`template` is `{ asset: <path> }` (shipped with the config), `{ key, bucket }` (replaceable at run time, 10 MB at most) or `{ inline: '<svg>…</svg>' }`. `data` is the template's whole context: `{{trigger.data.name}}` inside a template renders empty, so pass it through `data`.

Values are escaped for the output, so never add `escapeHtml`. Use `{{{safeHtml value}}}` for rich text. **Template Helpers** and **Document Template Helpers** list the helpers.

:::details When a template is refused

- A template that does not compile fails the step.
- A bucket template cannot call `regex`, `matchAll` or `log`.
- A picture comes from an asset, a stored file the config names, or a file this run produced; never a URL, and never a key from the request. It is read up to 100 MiB.
- In a run started by hand, a template or input file she may not download reads `Resource not found`.

:::

## Where the file goes

`output` is required: `{ filename, bucket?, key?, ifExists?, attachTo? }`. The step returns `{ key, filename, contentType, size, pages?, width?, height? }`, and a later step reads the file as `{ step: <name> }`.

Without `attachTo`, the file is temporary under `tmp/automations/`, swept after `STORAGE_TEMP_CLEANUP_AFTER` (24 hours). With `attachTo: { table, record, field, mode? }`, it is written into that attachment field, under the field's own rules.

:::details When writing the file is refused

- `bucket` without `attachTo`, or a `bucket` other than the field's, is refused by `validate`.
- `ifExists`: `overwrite` (default), `suffix` (`name-1.ext` up to `name-1000.ext`), `skip` or `fail`. `overwrite` and `skip` only take a file the same automation generated; a renamed automation no longer owns its old files.
- In a run started by hand, `attachTo` is her write: a record she may not change fails with `Resource not found`, and only a file this run generated is overwritten.
- A run nobody started attaches only files built from what the run brought in, a literal asset, or the target record's own attachments.
- `mode: replace` deletes the replaced file unless another record still names it.

:::

## PDF

`generatePdf` renders HTML to a paginated PDF: `pageSize` (`A4` by default, `A3`, `A5`, `Letter`, `Legal`), `orientation`, and `margins` in `mm`, `cm`, `in`, `pt` or `px`. `header` and `footer` are templates printed on every page, with `{{pageNumber}}` and `{{totalPages}}`.

## Images

An SVG template renders inside Sovrium, in Geist by default; declare a `.ttf` or `.otf` asset for Greek or another font. An HTML template renders in the browser engine at a `width` viewport (1200 by default). `format` is `png`, `jpeg` or `webp`.

```yaml
- name: socialCard
  type: document
  operator: generateImage
  props:
    template: { asset: templates/og-card.html }
    preset: og # 1200 × 630, edge to edge
    data: { title: '{{trigger.data.record.title}}' }
    output: { filename: 'card-{{trigger.data.record.id}}.png' }
```

:::details What an HTML render can reach

- Scripts are off. Images, fonts and stylesheets load from `assets` or `data:` URLs only; any other URL is removed unless `allowRemoteAssets: true`, which fetches through the outbound guard.
- With no renderer configured, the step fails with `renderer_unavailable`, naming the `RENDERER_*` variable. A limit or a timeout fails with `render_limit_exceeded` or `render_timeout`; nothing is written.
- An SVG over 16,384 pixels on a side, or 40 megapixels, is refused. An SVG fetches nothing.
- A zero or negative size, or a value outside its list, fails the step naming it. `preset: og` refuses `width`, `height`, `format: webp` and SVG.

:::
