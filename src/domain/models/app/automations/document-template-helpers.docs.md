# Document Template Helpers

> The helpers that exist only in the templates a document or email action renders (page breaks, pictures, QR codes and translations), plus partials and layouts, what changes in a Word template, and the reduced powers of a template stored in a bucket.

Every helper of **Template Helpers** works here too. A document or email template adds four helpers, partials and layouts.

```handlebars
<h1>{{t 'invoice.title'}}</h1>
{{image "images/logo.png" width=120}}
{{qrcode invoice.number size=180}}
{{> partials/address customer}}
{{pageBreak}}
```

## Helpers for documents and emails

They work in the `template` a document or email action renders, a PDF's `header` and `footer`, an email's `text`, and a templated `subject`. In an ordinary action prop, `t` prints its key and the others print nothing.

| Helper                                          | Does                                                                                                                                                                         | Example                                 |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `pageBreak`                                     | Starts a new page in a PDF or a Word document; nothing in plain text                                                                                                         | `</section>{{pageBreak}}`               |
| `image source [width=…] [height=…] [x=…] [y=…]` | Places a picture, sized in pixels; one of `width` or `height` alone keeps the proportions; `x` and `y` place it in an SVG                                                    | `{{image "images/logo.png" width=120}}` |
| `qrcode value [size=…] [margin=…] [ecc=…]`      | Draws a QR code of the value. `size` is the whole square with its quiet zone, in pixels (200 by default), `margin` in modules (4), `ecc` one of `L`, `M` (default), `Q`, `H` | `{{qrcode ticket.code size=180}}`       |
| `t "key"`                                       | The key's translation in the step's language, escaped like any value; the key itself when no language defines it                                                             | `{{t 'invoice.title'}}`                 |
| `formQuestion "form"`                           | In an email step only: the form's first question with one link per answer (see the forms' embedding article); any other render fails, naming the helper                      | `{{{formQuestion "nps-survey"}}}`       |

`t` reads `languages.translations` in the step's `locale` (a declared language, or `'{{trigger.data.lang}}'`), else the default language. The same language drives how amounts, numbers and dates print.

:::details When `image` or `qrcode` fails

- `image` never takes a URL: the step fails, naming the value. For a remote picture, use `<img src>` under `allowRemoteAssets`.
- `image` takes a declared asset path written in the template or config (`"images/logo.png"`), or a stored file the config names (`{ key, bucket }`) or an earlier step of the run produced (`{ step: renderBadge }`). A path or file reference that arrived with the run's data is refused.
- `qrcode` in a Word template fails the step. Draw it in an SVG or HTML template, or place a picture with `image`.
- Output over `RENDERER_MAX_OUTPUT_BYTES` (50 MB by default) fails the step with `render_limit_exceeded`, and nothing is written.

:::

## Partials and layouts

An asset of kind `partial` (a `.hbs` file) is available to every document and email template by its path, without the extension. A layout writes `{{> @partial-block}}` where the content goes.

```handlebars
{{> partials/party who=customer role="client"}}

{{#> layouts/letter}}
  <p>Dear {{client.name}},</p>
{{/layouts/letter}}
```

A partial renders with the same data, helpers and escaping as the template that includes it.

:::details When a partial is refused

- A partial name computed from data is refused. Write the name in the template.
- `validate` refuses a template naming a partial not declared in `assets`. A bucket template naming one fails the step.
- Partials nested more than 10 levels deep fail the step.

:::

## Word templates

A Word (`.docx`) template has every helper except partials, layouts and `qrcode`, which fail the step. Values are XML-escaped, so never add `escapeHtml`. Where a block tag such as `{{#each}}` may stand is under Word documents in **Document Actions**.

## Templates stored in a bucket

A template read from a bucket (`template: { key, bucket }`) is treated as written by whoever may upload to that bucket, so it renders with fewer powers.

:::details What a bucket template cannot do

- `regex`, `matchAll` and `log` fail the step, naming the helper.
- A name that is no helper is read as a value: bare it renders that value, with arguments it fails the step.
- A partial is always read from the config's `assets`, never from a bucket.

:::
