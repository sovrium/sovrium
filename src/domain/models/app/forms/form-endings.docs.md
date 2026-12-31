# Form Endings

> Choose the success a respondent sees from her answers with `endings`, and offer her a copy of her answers by email with `answerCopy`.

Use when the person asks: "show a different thank-you message to enterprise leads", "send B2B leads to the sales page", "email people a copy of what they answered".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
forms:
  - id: 1
    name: contact
    title: Contact Sales
    submitTo: { storeSubmission: true }
    answerCopy: true # an unticked "Email me a copy of my answers" box
    fields:
      - { kind: standalone, name: company_size, inputType: number }
    endings: # up to 20, tried in order on the stored answers
      - when: { field: company_size, operator: gte, value: 200 }
        onSuccess: { type: redirect, url: /enterprise }
    onSuccess: { type: message, message: 'Thanks, we reply within one business day.' } # when none holds
```

<!-- sovrium:options FormEndingSchema -->

## Constraints

- Conditions use the `visibleWhen` grammar. The first ending that holds is shown; when none does, `onSuccess` is.
- Refused when read, naming the form and the ending's position: a condition naming something the form does not answer.
- A redirect from an ending must be written in the config, never built from an answer.
- Every ending's content is part of the form's page: put nothing in one you would not show every respondent.
- `answerCopy` is offered only to a signed-in respondent with a confirmed email, on an instance with a mail transport. Ticked, it mails her account's address once the submission is accepted.
- The copy leaves out write-only columns and hidden fields; each answer stops at 500 characters, the copy at 64 KiB.
- At most 100 copies per form per hour; past that, the page says no copy could be sent.

## Prove it live

Submit with 250 employees: the browser lands on `/enterprise`; with 20, the message shows.
