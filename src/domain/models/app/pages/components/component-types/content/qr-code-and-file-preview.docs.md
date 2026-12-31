# QR Codes & File Previews

> `qr-code` draws a scannable symbol for a short link or any text, and `file-preview` shows a stored file inline, with its viewer and a download.

Use when the person asks: "put a QR code on the flyer page", "show the Wi-Fi password as a QR code", "show the handbook PDF right in the page", "let people download the invoice from the page".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: welcome
    path: /welcome
    components:
      - type: qr-code
        link: spring-promo # a short-link slug; or value: for any other text
        size: 240 # 160 pixels wide without a size
        ecc: H # raise to H when a logo covers part of the symbol
        props: { aria-label: 'Spring promo' }
      - type: file-preview
        file: { bucket: handbooks, key: employee-handbook.pdf } # the same file for every reader
        toolbar: [download, open, zoom, rotate] # zoom and rotate apply to images
```

<!-- sovrium:options type:qr-code -->

<!-- sovrium:options type:file-preview -->

## Constraints on `qr-code`

- Encode one payload: `link` for a short-link slug, or `value` for any other text, such as `'WIFI:T:WPA;S:Office;P:correct-horse;;'`. Both, or neither, fail `sovrium validate`. Write exactly one.
- `link` encodes the short URL, not the destination, so you can re-point a printed code. Scans are reported apart from clicks. The slug may name a link you have not declared yet.
- In a record drawer or a card, the value can come from the record: `value: $record.sku`, `props: { aria-label: $record.name }`. That symbol needs scripting.
- Give every symbol an `aria-label` for screen readers. It prints from the browser and stays scannable in the dark scheme.
- A payload too long for any QR version draws no symbol. The page still renders, and the wrapper's `data-qr-error` gives the reason.
- To check what a symbol encodes, read the wrapper's `data-qr-value` in the page source.
- Reference: no shadcn counterpart.

## Constraints on `file-preview`

- A PDF or an image shows inline, a sound or a video in the browser's player; other types get a Download button. Reference: shadcn/ui Item, shadcn/ui Button.
- Name the file with `field` (an attachment field of the bound record) or `file` (`{ bucket, key }`). Both together are refused: use one.
- With a multi-file field, `list: none` previews only the first file.
- An image's alt text comes from `altField`, else its file name.
- Each tool shows its icon and its word. Hide the words with a class on the `toolbar` part (`[&_[data-slot=button]_span]:sr-only`); the word stays the button's name. Rotate is a switch: Space turns it.
- A reader who may not read the record or the bucket sees no preview at all.
- A link to the file is always present for a browser that cannot show it.

## Prove it live

Open `/welcome`: the page source shows `data-qr-value` holding the short URL, and the handbook PDF shows inline with a Download button.
