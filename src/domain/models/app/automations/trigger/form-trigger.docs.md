# Form Submission Trigger

> Start an automation each time a declared form is submitted, on whichever page it appears, with the values and the submitter.

Use when the person asks: "when someone fills the contact form, create a lead", "email the team each access request", "route quote requests to sales", "after the form is sent, do something".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: leads
    fields: [{ id: 1, name: email, type: email }]
forms:
  - id: 1
    name: contact-request
    title: Contact us
    submitTo: { table: leads }
    fields: [{ kind: table-field, column: email, required: true }]
automations:
  - name: route-contact-request
    trigger: { type: form, form: contact-request } # the form's name, not a page path
    actions:
      - name: tellTheTeam
        type: email
        operator: send
        props:
          to: sales@riverside.example
          subject: 'New contact request'
          body: '{{trigger.data.email}} asked to be contacted.'
```

<!-- sovrium:options FormTriggerSchema -->

## Constraints

- `form` names a declared top-level form, so a form on several pages has one trigger. `event: opened` is covered in **Triggers Overview**.
- Values arrive at `{{trigger.data.<field>}}`. A signed-in submitter is at `{{trigger.user.*}}`; the submission's language at `{{trigger.data.meta.language}}`.
- Refused by `sovrium validate`: a `form` naming no declared form, so a rename cannot silently stop it.
- An anonymous submitter has no `trigger.user`. A field named `user` lands under `{{trigger.data.*}}`.
- `meta.language` is empty in an app that declares no languages.
- The submitter does not wait for the automation. Work that must finish before they see the reply belongs in the form's own `onSuccess`.

## Prove it live

Submit the contact form: the run history shows one run and sales receives the email.
