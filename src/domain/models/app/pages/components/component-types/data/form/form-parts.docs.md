# Styling a Form by Part

> `classes.parts` styles a form's title, body, labels, inputs, submit, errors and summary, and `props.className` lands on the form or its title depending on the kind of form.

Use when the person asks: "put the contact fields two by two", "make the submit button full width", "the form is too wide, make it narrower", "style the error messages in red".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: leads
    fields: [{ id: 1, name: name, type: single-line-text }, { id: 2, name: email, type: email }]
forms:
  - id: 1
    name: contact
    title: Contact us
    submitTo: { table: leads }
    fields: [{ kind: table-field, column: name }, { kind: table-field, column: email }]
pages:
  - name: contact
    path: /contact
    components:
      - type: form
        formRef: contact
        classes: { parts: { body: 'grid grid-cols-2 gap-4', submit: 'col-span-full' } } # two by two
```

## Constraints

- The parts are `title`, `description`, `body`, `label`, `input`, `submit`, `error` and `summary`. `root` lands on the element carrying `data-component-type`.
- On a page form, `props.className` lands on the `<form>`, so the form can be its own grid.
- On a `formRef` form, `props.className` lands on the element holding the title. Lay out the `<form>` through `classes.parts.body`.
- An embedded form fills its container. Add `w-fit` or `max-w-md` for a narrower one.
- With two forms on a page, each control id starts with the form's name, as in `form-contact-field-email`.
- A style for every form of the app goes in `design.components.form`; a style for one declared form: **Styling One Form**.

## Prove it live

Open `/contact`: name and email sit side by side, and the submit button spans the full width under them.
