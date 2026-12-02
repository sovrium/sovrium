# PDF Actions

> Merge, split and rearrange PDFs you already have, mark them with a watermark, a stamp or page numbers, fill their forms, read what they hold, or make one from pictures, all with no external engine.

`pdf` steps work on PDFs you already have, inside Sovrium, with no browser or office suite. To generate one from a template, use `document/generatePdf`.

```yaml
- name: buildClientFile
  type: pdf
  operator: merge
  props:
    inputs:
      - { step: storeCover }
      - file: { record: { table: clients, id: '{{trigger.data.id}}', field: signed_contract } }
        pages: '1-3'
      - { asset: legal/terms-2026.pdf }
    output:
      filename: 'client-file-{{trigger.data.reference}}.pdf'
      attachTo: { table: clients, record: '{{trigger.data.id}}', field: client_file }
```

| Operator     | Props                                                                                                                                                | Does                                                     |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `merge`      | `inputs`, `output`                                                                                                                                   | Joins PDFs, or chosen pages, into one                    |
| `split`      | `file`, `ranges?` or `every?`, `output`                                                                                                              | Cuts one PDF into several                                |
| `pages`      | `file`, `operation`, `pages`, `angle?`, `output`                                                                                                     | Deletes, extracts, reorders or rotates pages             |
| `watermark`  | `file`, `text` or `image`, `opacity?`, `angle?`, `position?`, `fontSize?`, `color?`, `width?`, `pages?`, `output`                                    | Draws a translucent mark across pages                    |
| `stamp`      | `file`, `text`, `image` or `pageNumbers`, `position?` or `at?`, `margin?`, `fontSize?`, `color?`, `opacity?`, `angle?`, `width?`, `pages?`, `output` | Places a mark at a precise spot                          |
| `fillForm`   | `file`, `fields`, `flatten?`, `output`                                                                                                               | Writes values into a PDF form                            |
| `inspect`    | `file`                                                                                                                                               | Reads pages, sizes, metadata, encryption and form fields |
| `fromImages` | `images`, `pageSize?`, `orientation?`, `fit?`, `margin?`, `output`                                                                                   | Makes a PDF of pictures, one page each                   |

<!-- sovrium:options PdfActionSchema -->

## Inputs

Each input, and every `file`, is a file reference. `{ file, pages }` takes only some pages:

| Form                                       | Reads                                                              |
| ------------------------------------------ | ------------------------------------------------------------------ |
| `'<key>'`                                  | a storage key                                                      |
| `{ key, bucket }`                          | a file in a bucket                                                 |
| `{ step: <name> }`                         | the file a previous step produced                                  |
| `{ asset: <path> }`                        | a private file declared in `assets`                                |
| `{ record: { table, id, field, index? } }` | the file in a record's attachment field (`index` defaults to `0`)  |
| `{ url }`                                  | a file fetched over the network; private-network addresses refused |

`pages` lists 1-based pages and ranges in order: `'3'`, `'1-3'`, `'5-'`, `'3,1-2'`. `inputs` and `pages` may each be one template, so the files a loop produced merge into one. The output follows **Document Actions**: temporary, or attached to a record.

:::details When an input is refused

- A file over 100 MiB, more than 100 inputs, or a merge past `RENDERER_MAX_PAGES` or `RENDERER_MAX_OUTPUT_BYTES` fails, naming the limit. Nothing is written.
- A file that is not a PDF fails, naming its position. A page beyond the end fails, naming the range and the page count.
- Password-protected PDFs are not opened; `inspect` reports them.
- A run nobody started attaches only what qualifies, as for **Document Actions**: a literal asset, or the same record's attachment read by no more people.

:::

## Splitting and changing pages

`split` writes one file per `ranges` item, per `every` pages, or per page, and returns `{ files, count }`. `{n}` in the output name is the part number.

```yaml
- name: splitStatements
  type: pdf
  operator: split
  props:
    file: { key: '{{trigger.data.bundle}}', bucket: library }
    every: 2
    output: { filename: 'statement-{n}.pdf' }
```

`pages` takes an `operation`: `delete` (one page must stay), `extract`, `reorder` (each page named exactly once) or `rotate` by `angle` 90, 180 or 270, added to the current rotation.

## Watermarks, stamps and page numbers

`watermark` draws a translucent mark, centred at 45 degrees by default. `stamp` places text, an image or `pageNumbers` at one of nine `position` anchors, or `at: { x, y }` in points from the top-left.

```yaml
- name: numberPages
  type: pdf
  operator: stamp
  props:
    file: { step: assembleReport }
    pageNumbers: { format: 'Page {n} of {total}', startAt: 1 }
    pages: '2-'
    output: { filename: report.pdf }
```

`{n}` and `{total}` take single braces and are read only inside `format`.

:::details When a mark fails

- Text uses Helvetica: a character it cannot draw (Chinese, Arabic, emoji) fails the step, naming it. The same holds for `fillForm`.
- `image` takes a PNG or a JPEG. A stamped image is a picture, not a cryptographic signature.

:::

## Forms

`fillForm` writes `fields` by name (the names `inspect` lists). `flatten: true` makes the values part of the page.

```yaml
- name: fillOnboarding
  type: pdf
  operator: fillForm
  props:
    file: { asset: forms/onboarding.pdf }
    fields:
      client_name: '{{trigger.data.company}}'
      accepts_terms: true
      plan: '{{trigger.data.plan}}'
    flatten: true
    output: { filename: 'onboarding-{{trigger.data.company}}.pdf' }
```

:::details When a form fill fails

A field name the form does not have, a value a choice field does not offer, or a PDF with no form fails the step, naming what is wrong.

:::

## Reading a PDF and making one from pictures

`inspect` writes nothing and returns `pages`, `pageSizes`, `metadata`, `encrypted` and `formFields` (each `{ name, type, value?, options? }`). An encrypted file is reported, so a later step can branch on it.

`fromImages` puts each picture on its own page: `pageSize` (`A4` by default, or `image` for the picture's own size), `orientation` (`auto`), `fit` (`contain`, `cover` or `stretch`) and `margin` in points.

:::details When a step is refused

- `fromImages` accepts JPEG, PNG and WebP; anything else fails, naming its position.
- From code, an agent or MCP: an `opacity` above 1, a negative `margin`, an `angle` other than 90, 180 or 270, a number given as text, an unknown `position`, or a missing `output` fails, naming the setting.

:::
