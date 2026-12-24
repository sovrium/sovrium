# Partials, Word and Bucket Templates

> Share a block between document and email templates with partials and layouts, and what changes in a Word template or a template stored in a bucket.

Use when the person asks: "use the same letterhead on every document", "reuse the address block", "fill our Word template", "let the team upload their own invoice template".

## Operation

No operation ships for this yet: declare the partial as an asset and name it in the template.

## Config

```yaml
- id: 1
  name: renderLetter
  type: document
  operator: generatePdf
  props:
    template: { asset: templates/letter.html } # includes partials/party and layouts/letter
    data: { client: '{{trigger.data.record}}' }
    output: { filename: 'letter-{{trigger.data.record.id}}.pdf' }
```

```handlebars
{{> partials/party who=client role="client"}}
{{#> layouts/letter}}
  <p>Dear {{client.name}},</p>
{{/layouts/letter}}
```

## Constraints on partials

- An asset of kind `partial` (a `.hbs` file) is available to every document and email template by its path, without the extension. A layout writes `{{> @partial-block}}` where the content goes.
- A partial renders with the same data, helpers and escaping as the template that includes it.
- Refused: a partial name computed from data; write the name in the template.
- `sovrium validate` refuses a template naming a partial not declared in `assets`; a bucket template naming one fails the step.
- Partials nested more than 10 levels deep fail the step.

## Constraints on Word templates

- A Word (`.docx`) template has every helper except partials, layouts and `qrcode`, which fail the step.
- Values are XML-escaped: never add `escapeHtml`. Where a block tag such as `{{#each}}` may stand: Word documents in **Document Actions**.

## Constraints on bucket templates

- A template read from a bucket (`template: { key, bucket }`) is treated as written by whoever may upload to that bucket, so it renders with fewer powers.
- `regex`, `matchAll` and `log` fail the step, naming the helper.
- A name that is no helper is read as a value: bare it renders that value, with arguments it fails the step.
- A partial is always read from the config's `assets`, never from a bucket.

## Prove it live

`sovrium validate` names `partials/party` when it is missing from `assets`; once declared, the rendered letter shows the party block above the text.
