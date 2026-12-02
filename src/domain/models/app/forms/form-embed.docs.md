# Embedding a Form on Another Website

> Open a form over another website, as a popup, a slider, a popover, a side tab or a full page, from one script.

A form with `embed.enabled` opens over another website from one script, `/forms/embed.js`. The operator names the sites allowed to show it in `SOVRIUM_FORM_EMBED_ORIGINS`.

```yaml
forms:
  - id: 1
    name: customer-survey
    title: Customer survey 2026
    submitTo: { table: survey_answers }
    embed:
      enabled: true # opt in; the operator names the sites
    fields:
      - { kind: table-field, column: email, required: true }
```

<!-- sovrium:options FormEmbedSchema -->

## On the host page

An element with `data-sovrium-form="<name>"` opens the form when pressed. `data-sovrium-mode` picks `popup` (the default), `slider`, `popover`, `side-tab` or `full-page`. `data-sovrium-label` names the side tab or the popover button.

```html
<button
  data-sovrium-form="customer-survey"
  data-sovrium-mode="popup"
>
  Take the survey
</button>
<div
  data-sovrium-form="customer-survey"
  data-sovrium-mode="side-tab"
  data-sovrium-label="Feedback"
></div>
<script src="https://forms.example.com/forms/embed.js"></script>
```

From code, `Sovrium.forms.open(name, { mode })` and `Sovrium.forms.close()` do the same.

## What the host page hears

The host page hears `sovrium:form-ready`, `sovrium:form-submitted` and `sovrium:form-closed` on `window`. Each carries `{ form }`, never the answers. A submission answered by one of the form's `endings` also carries `ending`, that ending's position.

```js
window.addEventListener('sovrium:form-submitted', (event) => {
  console.log('answered', event.detail.form)
})
```

:::details When a form will not open in a frame

- No site is named in `SOVRIUM_FORM_EMBED_ORIGINS`. Until one is, no site may frame any form.
- An entry with a path, a wildcard or a keyword refuses the start. Write each site as `https://shop.example.com`.
- The form has no `embed.enabled`. A form that does not opt in is never framed.
- `embed.enabled` on a form that asks for a sign-in or has an `access.password` is refused at load. A frame on another site carries no sign-in, so only a form everyone may answer can be embedded.
- A mode or a form name the script does not know opens nothing.
- A form taking one answer per browser cannot keep its mark in a browser that blocks storage for frames of other sites, so it can be answered again there.

:::

## A question in an email

`emailQuestion` lets an `email/send` step draw the form's first question inside the mail, one button per answer. The `formQuestion` helper places it, with the form's name written in the template.

```yaml
forms:
  - id: 1
    name: nps-survey
    title: How was your delivery?
    layout: multi-step
    submitTo: { table: nps_answers }
    emailQuestion: { enabled: true }
    steps:
      - { id: score, fields: [score] }
      - { id: comment, fields: [comment] }
    fields:
      - {
          kind: table-field,
          column: score,
          label: 'How likely are you to recommend us?',
          scale: { preset: nps },
          required: true,
        }
      - { kind: table-field, column: comment, label: 'What should we do better?' }
automations:
  - name: mail-nps
    trigger: { type: webhook, method: POST }
    actions:
      - name: mailSurvey
        type: email
        operator: send
        props:
          to: '{{trigger.data.email}}'
          subject: How was your delivery?
          body: '<p>Thanks for your order.</p>{{{formQuestion "nps-survey"}}}'
```

A button opens the form with that answer kept, on its second question for a multi-step form. Opening the link stores nothing and runs no automation, so a mail scanner that follows links records nothing. Only a press on the form sends the answers, and every gate of the form (sign-in, role, password) still applies.

:::details When the email question is refused

- The first question must take one click: a radio or select of at most ten written options, a rating, a scale, or a single-select column of at most ten options. Anything else, or choices read from a table, is refused at load.
- The form's name must be written in the template. A name taken from the run's data is refused at load.
- `formQuestion` works only in an `email/send` step's `body` or email `template`, not in a separate `text` template.
- A step naming a form that is not declared, has not opted in, or is a draft fails, naming the form, and sends nothing.
- A `first-answer` value the question does not offer is ignored. The form opens at its start.

:::
