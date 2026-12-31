# PDF Forms, Inspection & Pictures

> Fill a PDF form with your data, read what a PDF holds (pages, sizes, metadata, form fields), or make a PDF from pictures, inside Sovrium with no external engine.

Use when the person asks: "fill the onboarding form with the client's details", "which fields does this PDF form have?", "is this PDF password-protected?", "make one PDF of the receipt photos".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
buckets: [{ name: forms }]
automations:
  - name: onboarding-form
    trigger: { type: manual, requiredRole: admin }
    actions:
      - name: readForm
        type: pdf
        operator: inspect # writes nothing
        props: { file: { key: onboarding.pdf, bucket: forms } }
      - name: fillOnboarding
        type: pdf
        operator: fillForm
        props:
          file: { key: onboarding.pdf, bucket: forms }
          fields:
            {
              client_name: '{{trigger.data.company}}',
              accepts_terms: true,
              plan: '{{trigger.data.plan}}',
            }
          flatten: true # the values become part of the page
          output: { filename: 'onboarding-{{trigger.data.company}}.pdf' }
```

Which files a step may read: **PDF Actions**. Where the result goes: **Generated File Output**.

## Constraints on forms

- `fillForm` writes `fields` by name, the names `inspect` lists.
- A field name the form does not have, a value a choice field does not offer, or a PDF with no form fails the step, naming what is wrong.
- Text uses Helvetica: a character it cannot draw (Chinese, Arabic, emoji) fails the step, naming it.

## Constraints on inspect

- `inspect` writes nothing and returns `pages`, `pageSizes`, `metadata`, `encrypted` and `formFields` (each `{ name, type, value?, options? }`).
- An encrypted file is reported, not refused, so a later step can branch on it.

## Constraints on pictures

- `fromImages` puts each of `images` on its own page: `pageSize` (`A4` by default, or `image` for the picture's own size), `orientation` (`auto`), `fit` (`contain`, `cover` or `stretch`) and `margin` in points.
- It accepts JPEG, PNG and WebP; anything else fails, naming its position.
- A PNG or WebP above 50 million pixels fails, naming its position and its size. Resize it first.
- From code, an agent or MCP: a negative `margin`, a number given as text, or a missing `output` fails, naming the setting.

## Prove it live

Run it: `readForm` lists `client_name`, `accepts_terms` and `plan` in `formFields`, and the filled PDF shows the company's name in a field that can no longer be edited.
