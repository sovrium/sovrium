# Question in an Email

> **Feature Area**: Forms — Answering a form's first question from an email
> **Schema**: `src/domain/models/app/forms/email-question.ts`
> **E2E Specs**: `specs/forms/question-in-email.spec.ts`

## US-FORMS-QUESTION-IN-EMAIL: Draw a Form's First Question Inside an Email

**As a** developer who sends a satisfaction survey or a quick poll by email,
**I want to** draw the form's first question inside the message, one button per answer, so that a click opens the form with that answer already given,
**so that** more recipients start answering, while a mail filter that follows every link records nothing.

### Overview

Two halves:

- **The form opts in**: `forms[].emailQuestion: { enabled: true }`. Its first question must be answerable by one click: a `radio` or a `select` with at most ten written options, a `rating`, a `scale`, or a table field of a single-select column with at most ten options.
- **An email step draws it**: `{{{formQuestion "nps-survey"}}}`, in an email step's `body` or template, prints the question's label and one button per answer, each a link to the form with `?first-answer=<value>`.

### Configuration

```yaml
forms:
  - id: 1
    name: nps-survey
    title: How was your delivery?
    layout: multi-step
    submitTo: { table: nps_answers }
    emailQuestion:
      enabled: true
    steps:
      - { id: score, fields: [score] }
      - { id: comment, title: Tell us more, fields: [comment] }
    fields:
      - kind: standalone
        name: score
        label: How likely are you to recommend us?
        inputType: scale
        scale: { preset: nps }
      - { kind: standalone, name: comment, label: What should we do better?, inputType: long-text }

automations:
  - name: send-nps
    trigger: { type: webhook, method: POST }
    actions:
      - name: mailSurvey
        type: email
        operator: send
        props:
          to: '{{trigger.data.email}}'
          subject: How was your delivery?
          body: |
            <p>Thanks for your order.</p>
            {{{formQuestion "nps-survey"}}}
```

### What a click does

- **Opening a link writes nothing**: no answer, no submission and no automation, so a scanner that follows every link in a message casts no vote.
- **A multi-step or one-question form opens on its second question**, the first answer kept, with a status saying it was kept. A single-page form opens with the answer selected. A form of one question opens with the answer selected and one button, Send my answer.
- **A value the question does not offer is ignored**, and the form opens at its start.
- **The form's gates stay in front**: a sign-in, a role, email domains, a password and a closed window apply to the link as to any address, and the answer survives a sign-in.
- Answering inside the message itself (AMP for Email, Outlook actionable messages) is not offered: it needs each sender registered with Google or Microsoft.

Unit contract (DEC-1420 point 22): the helper fails in any render that is not an email step's, a render that names no target included, rather than printing a question nothing replaces.

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                                                                                                    | Status |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-FORMS-QUESTION-IN-EMAIL-001        | An email step with `{{{formQuestion "<form>"}}}` mails the first question's label and one link per answer, each an absolute address of the form with `first-answer`, named by its answer's label, and the plain-text part lists each answer with its address | ✅     |
| APP-FORMS-QUESTION-IN-EMAIL-002        | Opening an answer's link stores nothing and fires no automation; a multi-step form opens on its second question with the answer kept and a status saying so, the focus on that question, and sending files both answers                                      | ✅     |
| APP-FORMS-QUESTION-IN-EMAIL-003        | A one-question poll opened from its link shows the answer selected, a status asking to check it and a Send my answer button, and stores nothing until that button is pressed; in French the status and the button say « vous »                               | ✅     |
| APP-FORMS-QUESTION-IN-EMAIL-004        | A `first-answer` the question does not offer is ignored and the form opens at its start; `first-answer` on a form that has not opted in is ignored; the helper naming such a form fails the step and sends nothing                                           | ✅     |
| APP-FORMS-QUESTION-IN-EMAIL-005        | `emailQuestion` on a form whose first question is a text field, or a choice read from a table, is refused when the config is read, naming the form and the field, while a scale validates                                                                    | ✅     |
| APP-FORMS-QUESTION-IN-EMAIL-006        | On a form that asks for a sign-in, a link opened signed out leads to sign-in and back to the form with the answer kept; a closed form's link opens its closed page                                                                                           | ✅     |
| APP-FORMS-QUESTION-IN-EMAIL-REGRESSION | A shop mails its NPS survey after a delivery, a customer clicks a score, adds a comment and sends, and a mail scanner opening every link records nothing                                                                                                     | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/forms/email-question.ts` — `FormEmailQuestionSchema`, the form's `emailQuestion` key
- **Helpers**: the email template helpers beside `{{image}}` and `{{qrcode}}`, see `src/domain/models/app/automations/document-template-helpers.docs.md`
- **Origin**: the address an email's unsubscribe link uses, read through the server-origin port
- **Related**: [prefill.md](./prefill.md) — `$query` prefill, the hand-made alternative this replaces
- **Related**: [multi-step.md](./multi-step.md) — the step the click opens on

### Implementation Notes

- **Inspiration**: Typeform's email embed (the first question drawn in the message, a click opening the form with the answer given) and Microsoft Forms' polls in Outlook. Sovrium keeps the decision on the form: the link opens, a press sends.
