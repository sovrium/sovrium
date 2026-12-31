# Templating: Document Template Helpers

> **Feature Area**: Automations - Templating
> **Schema**: `src/domain/models/app/automations/template.ts` (the helper catalogue), `src/domain/models/app/automations/actions/document/shared.ts` (`TemplateLocaleSchema`)
> **Decisions**: DEC-358 (these helpers), DEC-355 rule 5 (who may name a stored file), DEC-353 (template limits, image sources from run data), DEC-329 (one language, escaping by output), ADR-040 D8 rule 8 (untrusted templates)
> **Related**: [template-helpers.md](../template-helpers.md) — the formatting helpers every template has; [partials-and-layouts.md](partials-and-layouts.md); [translations.md](translations.md)

## US-AUTOMATIONS-TEMPLATING-HELPERS: Document template helpers

**As a** developer,
**I want to** use helpers built for documents — groups of N for label sheets, page breaks, amounts in the reader's format, pictures and QR codes — inside the templates my document and email actions render,
**so that** a sheet of 21 labels per page, an invoice with its logo and a ticket with its QR code are written as one template instead of a script that copies a Google Doc and fills numbered slots.

### Overview

These helpers exist in every template a `document/*` action or `email/send` renders (HTML, SVG, Word, plain text). They follow the template's escaping: what they print from data is escaped like any value, and the markup they produce themselves is the only markup they add.

| Helper                                  | Prints                                                                                                                                                                                                  |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{{#each (chunk labels 21)}}…{{/each}}` | the list cut into groups of 21, the last one shorter. `pad=true` fills the last group with empty entries up to 21, so a label grid keeps its shape (`{{#if this}}` tells an empty slot apart)           |
| `{{pageBreak}}`                         | a page break: a `break-after: page` block in HTML, a page break in a Word document, nothing in plain text                                                                                               |
| `{{formatCurrency total "EUR"}}`        | an amount in the render's locale (`1 234,50 €` in French, `€1,234.50` in English). A third argument names a locale explicitly (`"de-DE"`). Without `locale` and without `languages`, the `en-US` format |
| `{{formatNumber ratio 2}}`              | a number with 2 decimals in the render's locale; a third argument names a locale explicitly                                                                                                             |
| `{{default client.vat "—"}}`            | the value, or the fallback when it is empty (a bucket template has it too)                                                                                                                              |
| `{{image "images/logo.png" width=120}}` | a picture: a declared image asset, a stored file the configuration names, or a file an earlier step of this run produced. Never a URL. `width` / `height` in pixels; one alone keeps the proportions    |
| `{{qrcode ticket.code size=180}}`       | a QR code of the value, drawn inside the binary. `size` (pixels, the whole square with its quiet zone, default 200), `margin` (modules, default 4), `ecc` (`L`, `M` — default —, `Q`, `H`)              |

**What `image` and `qrcode` produce depends on the output**, since each format holds a picture its own way:

| Output            | `{{image}}`                                                                     | `{{qrcode}}`                            |
| ----------------- | ------------------------------------------------------------------------------- | --------------------------------------- |
| HTML (PDF, image) | `<img>` with the picture inlined as a `data:` URL — the render never fetches it | inline `<svg>`                          |
| SVG               | `<image>` with the picture inlined (`x=` / `y=` place it)                       | a nested `<svg>` (`x=` / `y=` place it) |
| Email             | `<img src="cid:…">`, the picture attached to the message as an inline part      | the same, the code drawn as a PNG       |
| Word              | a picture in the document, at the given size                                    | refused: the step fails naming `qrcode` |

**A template stored in a bucket** — which anyone allowed to write to that bucket could have replaced — is rendered with the helpers above and the formatting helpers, but without `regex`, `matchAll` and `log`: one of those fails the step, naming the helper.

**Who may name a stored file.** A picture read from a bucket is chosen by the configuration, never by the request. `data: { partner: { logo: { key: '{{trigger.data.logoKey}}', bucket: library } } }` is the configuration's: the request fills in which key, the configuration fixes the bucket and the shape. `data: { partner: '{{trigger.data.partner}}' }` hands the template whatever the request posted, so a `{ key, bucket }` inside it is refused — otherwise anyone who can call the webhook and knows a key could put any file of that bucket into the generated document. A picture an earlier step of the same run produced (`logo: '{{steps.logo}}'`), a declared image asset and a `data:` URL stay allowed. The refusal fails the step before anything is written, and names the template and the image.

**A plain-string image source from run data cannot name a declared asset** (DEC-353). `{{image "images/logo.png"}}` written in the template, or `logo: images/logo.png` written in the configuration, names the asset. `logo: '{{trigger.data.logo}}'` hands the choice to the request: the value is run data, and run data does not get to pick among the app's private assets, so a value that matches a declared asset path is refused like a posted `{ key, bucket }`. The same holds for the `header` and `footer` templates of a PDF.

**Template limits** (DEC-353). Every template render is bounded, whatever the data:

- `padStart` and `padEnd` pad to at most 10,000 characters, the bound of `repeat`; a larger length is reduced to it.
- `chunk` takes a group size of at most 1,000. A larger size is refused, not reduced: the step fails with an error naming `chunk` and the limit, and nothing is written. Within that bound `pad=true` fills the last group up to the full size, whatever the list's length — 5 labels on a 21-label sheet get their 16 empty slots.
- The rendered text of a template — before any engine sees it — is at most `RENDERER_MAX_OUTPUT_BYTES` (50 MB by default); past it the step fails with `render_limit_exceeded`, naming the limit, and nothing is written.

Failures name the helper and the value: `image: "https://cdn.example.com/logo.png" is not a declared asset or a stored file; a remote image loads only through <img src> with allowRemoteAssets`, `qrcode is not available in a Word template; use an image`, `regex is not available in a template stored in a bucket`, and a stored file posted in the request names the template (`templates/badge.svg`), the image and the key.

### Configuration

```yaml
automations:
  - name: print-labels
    trigger:
      type: webhook
      method: POST
    actions:
      - name: renderLabels
        type: document
        operator: generatePdf
        props:
          template:
            inline: >-
              {{#each (chunk labels 21 pad=true)}}<section class="sheet">{{#each this}}
              <div class="label">{{#if this}}{{this.name}}<br>{{this.city}}{{/if}}</div>
              {{/each}}</section>{{pageBreak}}{{/each}}
          data:
            labels: '{{trigger.data.labels}}'
          output:
            filename: labels.pdf
```

### Acceptance Criteria

| Spec ID                                        | Criterion                                                                                                                                            | Status |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-TEMPLATING-HELPERS-001          | chunk cuts a list into groups of the given size, in order, the last group holding what is left                                                       | ✅     |
| APP-AUTOMATION-TEMPLATING-HELPERS-002          | chunk with pad fills the last group with empty entries, so every group has the same number of slots                                                  | ✅     |
| APP-AUTOMATION-TEMPLATING-HELPERS-003          | pageBreak in an HTML template starts a new page of the PDF                                                                                           | ✅     |
| APP-AUTOMATION-TEMPLATING-HELPERS-004          | pageBreak in a Word template inserts a page break into the document                                                                                  | ✅     |
| APP-AUTOMATION-TEMPLATING-HELPERS-005          | formatCurrency and formatNumber print in the locale of the step                                                                                      | ✅     |
| APP-AUTOMATION-TEMPLATING-HELPERS-006          | A locale passed to formatCurrency or formatNumber wins over the locale of the step                                                                   | ✅     |
| APP-AUTOMATION-TEMPLATING-HELPERS-007          | A template stored in a bucket can use default and the formatting helpers                                                                             | ✅     |
| APP-AUTOMATION-TEMPLATING-HELPERS-008          | A template stored in a bucket that calls regex fails the step naming the helper                                                                      | ✅     |
| APP-AUTOMATION-TEMPLATING-HELPERS-009          | image embeds a declared image asset into an HTML render at the given width, and nothing is fetched                                                   | ✅     |
| APP-AUTOMATION-TEMPLATING-HELPERS-010          | image draws a declared image asset into an SVG render at the given place                                                                             | ✅     |
| APP-AUTOMATION-TEMPLATING-HELPERS-011          | image in an email template attaches the picture to the message and shows it through its content id                                                   | ✅     |
| APP-AUTOMATION-TEMPLATING-HELPERS-012          | image in a Word template places the picture in the document at the given width                                                                       | ✅     |
| APP-AUTOMATION-TEMPLATING-HELPERS-013          | image draws a stored file the configuration names, or a picture an earlier step of the run produced                                                  | ✅     |
| APP-AUTOMATION-TEMPLATING-HELPERS-014          | image given a URL fails the step naming the helper and the value, and nothing is fetched                                                             | ✅     |
| APP-AUTOMATION-TEMPLATING-HELPERS-015          | qrcode draws a QR code of its value into an SVG render, a different value giving a different code                                                    | ✅     |
| APP-AUTOMATION-TEMPLATING-HELPERS-016          | qrcode in an email template attaches the code as a picture and shows it through its content id                                                       | ✅     |
| APP-AUTOMATION-TEMPLATING-HELPERS-017          | qrcode in a Word template fails the step naming the helper                                                                                           | ✅     |
| APP-AUTOMATION-TEMPLATING-HELPERS-018          | image given a stored file the request posted is refused naming the template and the image, and no document is written                                | ✅     |
| APP-AUTOMATION-TEMPLATING-HELPERS-019          | padStart and padEnd never produce more than 10,000 characters, whatever length they are given                                                        | ✅     |
| APP-AUTOMATION-TEMPLATING-HELPERS-020          | chunk refuses a group size above 1,000 with an error naming the helper and the limit, while a group of up to 1,000 is always padded to its full size | ✅     |
| APP-AUTOMATION-TEMPLATING-HELPERS-021          | Rendered template text above RENDERER_MAX_OUTPUT_BYTES fails the step with render_limit_exceeded, and nothing is written                             | ✅     |
| APP-AUTOMATION-TEMPLATING-HELPERS-022          | An image source given as a plain string from run data never resolves to a declared asset, in a template or a PDF header or footer                    | ✅     |
| APP-AUTOMATION-TEMPLATING-HELPERS-023          | get in a template stored in a bucket reads the fields a value itself holds, and renders empty for a name it does not hold                            | ✅     |
| APP-AUTOMATION-TEMPLATING-HELPERS-REGRESSION   | A developer prints a padded label sheet with page breaks, an invoice with its logo and a ticket with its QR code                                     | ✅     |
| APP-AUTOMATION-TEMPLATING-HELPERS-REGRESSION-2 | A webhook caller cannot embed a stored file of the bucket into a generated document                                                                  | ✅     |

### Implementation References

- **Helper registry**: `src/infrastructure/templates/handlebars-helpers.ts` (`formatCurrency`, `formatNumber`, `default`)
- **Catalogue**: `src/domain/models/app/automations/template.ts` (`COLLECTION_HELPERS`, `NUMBER_HELPERS`, …)
- **Word pictures**: the `stages` seam of `ooxml/docx-template.ts` (a stage per part adds the drawing and its media relationship)
- **QR encoding**: pure TypeScript inside the binary (no dependency in ADR-040's list)
