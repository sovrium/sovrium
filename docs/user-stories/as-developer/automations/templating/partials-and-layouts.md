# Templating: Partials and Layouts

> **Feature Area**: Automations - Templating
> **Schema**: `src/domain/models/app/assets/asset.ts` (the `partial` kind)
> **Decisions**: DEC-358 rule 3 (partials from assets), DEC-327 (`assets`), DEC-329 rule 4 (an isolated engine per render)
> **Related**: [helpers.md](helpers.md), [translations.md](translations.md), [email-rendering.md](../actions/email-rendering.md) (email layouts)

## US-AUTOMATIONS-TEMPLATING-PARTIALS-AND-LAYOUTS: Partials and layouts

**As a** developer,
**I want to** write a letterhead, an address block or an email frame once as a partial and include it from many templates,
**so that** changing the company's legal footer or brand colours is one file, not twenty templates that drift apart.

### Overview

An asset of kind **`partial`** (a `.hbs` file, or any path declared with `kind: partial`) is available to every template a `document/*` action or `email/send` renders, **by its path without the extension**:

- `{{> partials/address customer}}` includes `partials/address.hbs`, with `customer` as its context (without one, it sees the template's `data`). Hash arguments work as in Handlebars: `{{> partials/address who=customer}}`.
- `{{#> layouts/letter}}…{{/layouts/letter}}` wraps a block in a **layout**: the layout writes `{{> @partial-block}}` where the block goes.

A partial is rendered with the template it is included from — the same `data`, the same escaping, the same helpers, the same sandbox. It is **read from `assets` only**: a template stored in a bucket may include the declared partials, but a partial is never read from a bucket.

| When                                                                         | Then                                                                                                          |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| An asset or inline template names a partial no `partial` asset declares      | `validate` refuses it: `template <where> includes partial "partials/footer", which no partial asset declares` |
| A template stored in a bucket names an undeclared partial                    | the step fails: `partial "partials/footer" is not declared in assets`                                         |
| A partial includes itself, directly or through others, deeper than 10 levels | the step fails: `partial "partials/tree" nests more than 10 levels deep`                                      |
| A Word template uses `{{> …}}`                                               | the step fails: `partials are not available in a Word template`                                               |

### Configuration

```yaml
assets:
  - path: partials/letterhead.hbs
  - path: layouts/letter.hbs
  - path: templates/reminder.html
automations:
  - name: payment-reminder
    trigger:
      type: webhook
      method: POST
    actions:
      - name: renderReminder
        type: document
        operator: generatePdf
        props:
          template: { asset: templates/reminder.html }
          data:
            invoice: '{{trigger.data}}'
          output:
            filename: 'reminder-{{trigger.data.number}}.pdf'
```

`templates/reminder.html` reads `{{#> layouts/letter}}<p>Invoice {{invoice.number}} is overdue.</p>{{/layouts/letter}}`, and `layouts/letter.hbs` reads `{{> partials/letterhead}}<main>{{> @partial-block}}</main>`.

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                                                            | Status |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-TEMPLATING-PARTIALS-001        | A partial asset is included by its path in a document template and rendered with the same data                       | ✅     |
| APP-AUTOMATION-TEMPLATING-PARTIALS-002        | A partial asset is included by its path in an email template                                                         | ✅     |
| APP-AUTOMATION-TEMPLATING-PARTIALS-003        | A layout partial wraps the content of the block that names it where it writes the partial block                      | ✅     |
| APP-AUTOMATION-TEMPLATING-PARTIALS-004        | A partial given a context or hash arguments renders those values                                                     | ✅     |
| APP-AUTOMATION-TEMPLATING-PARTIALS-005        | A value from data that contains markup is escaped inside a partial as in the template itself                         | ✅     |
| APP-AUTOMATION-TEMPLATING-PARTIALS-006        | An asset or inline template naming an undeclared partial is refused by validate, naming the template and the partial | ✅     |
| APP-AUTOMATION-TEMPLATING-PARTIALS-007        | A template stored in a bucket can include a declared partial                                                         | ✅     |
| APP-AUTOMATION-TEMPLATING-PARTIALS-008        | A template stored in a bucket naming an undeclared partial fails the step naming the partial                         | ✅     |
| APP-AUTOMATION-TEMPLATING-PARTIALS-009        | A partial including itself fails the step naming the partial and the depth, and the server keeps answering           | ✅     |
| APP-AUTOMATION-TEMPLATING-PARTIALS-010        | A Word template using a partial fails the step saying partials are not available in Word                             | ✅     |
| APP-AUTOMATION-TEMPLATING-PARTIALS-REGRESSION | A developer renders a letter and an email through one shared letterhead and layout                                   | ✅     |

### Implementation References

- **Per-render registration**: partials go through Handlebars' per-call `partials` runtime option on the isolated instance, never `registerPartial` on a shared one
- **Asset kind**: `partial` in `ASSET_KINDS`; `.hbs` maps to it
