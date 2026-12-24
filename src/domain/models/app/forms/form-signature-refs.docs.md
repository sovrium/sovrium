# Signatures, Sections and Reused Questions

> Add a signing well, a heading that divides the form, or a question declared in another form, with the `signature`, `section` and `question-ref` field kinds.

Use when the person asks: "the client should sign the form", "split the form under headings", "reuse the same consent question in every form".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: agreements
    fields:
      [
        { id: 1, name: client_name, type: single-line-text },
        { id: 2, name: signature, type: signature },
      ]
forms:
  - id: 1
    name: consent
    title: Consent
    submitTo: { storeSubmission: true }
    fields: [{ kind: standalone, name: photo_ok, inputType: checkbox, label: Photos may be used }]
  - id: 2
    name: agreement
    title: Agreement
    submitTo: { table: agreements }
    fields:
      - { kind: section, heading: Your details, description: As on your ID. }
      - { kind: table-field, column: client_name }
      - { kind: question-ref, form: consent, field: photo_ok, required: true }
      - {
          kind: signature,
          name: signature,
          statement: I accept the terms.,
          bind: { column: signature },
        }
```

<!-- sovrium:options SectionFieldSchema -->

<!-- sovrium:options SignatureFieldSchema -->

<!-- sovrium:options QuestionRefFieldStruct -->

## Constraints

- A `section` draws a heading and a description and submits nothing. On a one-question or multi-step form it shows with the field after it.
- A `signature` shows its `statement` (else its label) above a signing well; sending the form is the consent. `bind: { column }` stores it in a `signature` column; `bind: { flow, signer }` signs as a signer of a signing flow (**Signing Flows**) and creates no row.
- Refused: binding directly a column a signing flow signs; bind the flow instead. A form bound to a flow, submitted outside its signing session, answers not found and stores nothing.
- A `question-ref` places a standalone question of another form; only `required` and `visibleWhen` are set locally.
- Refused: a reference to a table field, a calculation, a signature, a section, another reference, a question naming another field of its form, or a name the form already uses.
- A referenced `optionsSource` is read with the placing form's authority: on a public form, everyone sees its display column.

## Prove it live

Open `/forms/agreement`: "Your details" heads the form, the photo question is required, and sending stores the drawn signature on the agreement.
