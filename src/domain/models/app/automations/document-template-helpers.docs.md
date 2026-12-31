# Document Template Helpers

> The helpers that exist only in the templates a document or email action renders (page breaks, pictures, QR codes and translations), plus partials and layouts, what changes in a Word template, and the reduced powers of a template stored in a bucket.

Use when the person asks: "put our logo on the invoice", "add a QR code to each ticket", "start each client on a new page", "translate the invoice title into the client's language".

## Operation

No operation ships for this yet: write the helpers in the template the step renders.

## Config

```yaml
- id: 1
  name: renderTicket
  type: document
  operator: generatePdf
  props:
    template: { asset: templates/ticket.html } # holds the helpers below
    data: { ticket: '{{trigger.data.record}}' }
    locale: '{{trigger.data.record.lang}}' # the language t reads
    output: { filename: 'ticket-{{trigger.data.record.code}}.pdf' }
```

```handlebars
<h1>{{t 'ticket.title'}}</h1>
{{image 'images/logo.png' width=120}}
{{qrcode ticket.code size=180}}
{{pageBreak}}
```

## Constraints

- They work in the `template` a document or email action renders, a PDF's `header` and `footer`, an email's `text`, and a templated `subject`. In an ordinary action prop, `t` prints its key and the others print nothing. Every helper of **Template Helpers** works here too.
- `pageBreak`: a new page in a PDF or Word document; nothing in plain text.
- `image source [width=…] [height=…] [x=…] [y=…]`: a picture sized in pixels; `width` or `height` alone keeps the proportions; `x` and `y` place it in an SVG.
- `qrcode value [size=…] [margin=…] [ecc=…]`: `size` is the whole square with its quiet zone (200 px by default), `margin` in modules (4), `ecc` `L`, `M` (default), `Q` or `H`.
- `t "key"`: the key's translation from `languages.translations` in the step's `locale` (a declared language, or `'{{trigger.data.lang}}'`), else the default language; the key itself when no language defines it. Escaped like any value. The same language drives how amounts, numbers and dates print.
- `formQuestion "form"`: in an email step only, the form's first question with one link per answer (`{{{formQuestion "nps-survey"}}}`); any other render fails, naming the helper.

## Constraints on pictures

- `image` never takes a URL: the step fails, naming the value. For a remote picture, use `<img src>` under `allowRemoteAssets`.
- `image` takes a declared asset path written in the template or config (`"images/logo.png"`), a stored file the config names (`{ key, bucket }`), or one an earlier step produced (`{ step: renderBadge }`). A path or file reference that arrived with the run's data is refused.
- `qrcode` in a Word template fails the step: draw it in an SVG or HTML template, or place a picture with `image`.
- Output over `RENDERER_MAX_OUTPUT_BYTES` (50 MB by default) fails the step with `render_limit_exceeded`; nothing is written.
- Partials, layouts, Word templates and bucket templates: **Partials, Word and Bucket Templates**.

## Prove it live

Run the automation on one ticket: the PDF shows the logo, a QR code that scans to the ticket's code, and the title in the ticket's language.
