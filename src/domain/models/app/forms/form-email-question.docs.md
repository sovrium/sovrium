# Form Question in an Email

> Draw a form's first question inside a mail, one button per answer, with `emailQuestion` and the `formQuestion` helper.

Use when the person asks: "put the NPS score buttons in the delivery email", "let customers answer from the email", "one-click rating in the mail".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: nps_answers
    fields: [{ id: 1, name: score, type: integer }, { id: 2, name: comment, type: long-text }]
forms:
  - id: 1
    name: nps-survey
    title: How was your delivery?
    layout: multi-step
    submitTo: { table: nps_answers }
    emailQuestion: { enabled: true }
    steps: [{ id: score, fields: [score] }, { id: comment, fields: [comment] }]
    fields:
      - {
          kind: table-field,
          column: score,
          label: How likely are you to recommend us?,
          scale: { preset: nps },
          required: true,
        }
      - { kind: table-field, column: comment, label: What should we do better? }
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

## Constraints

- A button opens the form with that answer kept, on its second question for a multi-step form.
- Opening the link stores nothing and runs no automation, so a mail scanner following links records nothing. Only a press on the form sends the answers, and every gate (sign-in, role, password) still applies.
- Refused at load: a first question that takes more than one click (allowed: a radio or select of at most ten written options, a rating, a scale, a single-select column of at most ten options); choices read from a table; a form name taken from the run's data instead of written in the template.
- `formQuestion` works only in an `email/send` step's `body` or email `template`, not in a separate `text` template.
- A step naming a form that is undeclared, not opted in, or a draft fails, naming the form, and sends nothing.
- A `first-answer` value the question does not offer is ignored; the form opens at its start.

## Prove it live

Trigger `mail-nps` and press 9 in the mail: the form opens on "What should we do better?" with 9 kept.
