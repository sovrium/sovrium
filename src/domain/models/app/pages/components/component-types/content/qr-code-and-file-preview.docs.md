# QR Codes & File Previews

> `qr-code` draws a scannable symbol for a short link or any text, and `file-preview` shows a stored file inline, with its viewer and a download.

A `qr-code` draws a symbol a phone can scan. A `file-preview` shows a stored file in the page.

```yaml
components:
  - type: qr-code
    link: spring-promo # a short-link slug
    size: 240
    props: { aria-label: 'Spring promo' }
  - type: file-preview
    field: invoice # an attachment field of the bound record
```

## `qr-code`

Encode one payload: `link` for a short-link slug, or `value` for any other text. Reference: no shadcn counterpart.

```yaml
- type: qr-code
  value: 'WIFI:T:WPA;S:Office;P:correct-horse;;'
  ecc: H # raise to H when a logo covers part of the symbol
  props: { aria-label: 'Office Wi-Fi', className: w-48 } # 160 pixels wide without a size
```

Give every symbol an `aria-label` for screen readers. It prints from the browser and stays scannable in the dark scheme.

`link` encodes the short URL, not the destination, so you can re-point a printed code. Scans are reported apart from clicks.

In a record drawer or a card, the value can come from the record. That symbol needs scripting:

```yaml
- type: qr-code
  value: $record.sku
  props: { aria-label: $record.name }
```

:::details When a symbol is refused or missing

- Both `link` and `value`, or neither, fail `sovrium validate`. Write exactly one.
- The slug may name a link you have not declared yet.
- A payload too long for any QR version draws no symbol. The page still renders, and the wrapper's `data-qr-error` gives the reason.
- To check what a symbol encodes, read the wrapper's `data-qr-value` in the page source.

:::

<!-- sovrium:options type:qr-code -->

## `file-preview`

A stored file shown inline: a PDF or an image, a sound or a video in the browser's player, or a Download button for other types. Reference: shadcn/ui Item, shadcn/ui Button.

```yaml
- type: file-preview
  file: { bucket: handbooks, key: employee-handbook.pdf } # the same file for every reader
  toolbar: [download, open, zoom, rotate] # zoom and rotate apply to images
  list: none # with a multi-file field, preview only the first
```

Name the file with `field` (an attachment field of the record) or `file`. An image's alt text comes from `altField`, else its file name.

:::details When no preview shows

- A reader who may not read the record or the bucket sees no preview at all.
- `field` and `file` together are refused. Use one.
- A link to the file is always present for a browser that cannot show it.

:::

<!-- sovrium:options type:file-preview -->
