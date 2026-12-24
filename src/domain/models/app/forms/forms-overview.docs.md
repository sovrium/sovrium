# Forms Overview

> Declaring a form in the top-level `forms` array: where a submission goes, the routes it answers on, who may reach it, and placing it on a page.

Use when the person asks: "a contact form that saves leads", "a public sign-up form", "put the request form on the home page", "only members can fill in the survey".

## Operation

`add_page` with `pattern: form` makes a page that adds a record to a table (`who: anyone` for a public form):

```bash
sovrium op add_page --json '{"pattern": "form", "entity": "Leads", "who": "anyone"}'
```

Questions, routing to an automation and access rules have no operation yet: edit the config.

## Config

```yaml
tables:
  - name: leads
    fields: [{ id: 1, name: email, type: email }, { id: 2, name: message, type: long-text }]
forms:
  - id: 1
    name: contact # what pages and automation triggers reference
    title: Contact Sales
    path: /contact # a second address beside /forms/contact
    access: { require: all } # or authenticated, or a list of roles; redirectTo sends a refused visitor away
    submitTo: { table: leads, mapping: { userEmail: email } } # mapping: form field to column
    fields:
      - { kind: table-field, column: email, required: true, width: half }
      - { kind: table-field, column: message }
pages:
  - name: landing
    path: /
    components: [{ type: form, formRef: contact, props: { label: Get in touch } }]
```

<!-- sovrium:options FormSchema depth=1 -->

<!-- sovrium:options SubmitToSchema -->

<!-- sovrium:options FormAccessSchema -->

## Constraints

- Every form needs an `id`, a `name`, a `title`, a `submitTo` and one field.
- `submitTo` takes `table`, `automation` (runs once the row and the ledger entry are saved), `storeSubmission`, or a mix. Refused: none of them.
- Without `mapping`, a `table-field` question writes the column of its name; a standalone question writes none. Refused: a `mapping` target that is not a column.
- An answer mapped into a `relationship` column must name a record the question offers, or nothing is stored. Bind a `table-field` question to the link, with its own `optionsSource` on the related table, valued by `id`.
- `storeSubmission` left out stores a submission sent from the form's own address, not one from a page placing the form.
- When the database refuses a submission, the reason shows under the field it refused.
- `/forms/{name}` always answers; an unknown name is a `404`. `path` starts with `/`, two to 256 URL-safe characters, static. Refused: the prefixes `/api/`, `/admin/`, `/forms/`, `/auth/`, and a path colliding with a page (validation names both).
- A signed-in person sees a link back to the app (`auth.landingPath`, else `/`) and a Sign out button above the form.
- A form open to `all` cannot give a field a default that reads the signed-in person: require a sign-in, or use `prefill`.
- `width` (`half`, `third`, `two-thirds`) puts questions on one row while they fit; under 480 pixels each takes the row. Refused on a one-question form, with `labelPlacement: side`, and in a repeating group.

## Constraints on placing a form

- A placed form keeps its fields, steps, rules and success handling. The page's access applies as well as the form's.
- A form never shows a reader a field she may neither read nor write (**Table Permissions**).
- To edit data already in the app, use the page `form` component on a table instead.
- `classification` shows a label such as Confidential and a sentence on handling wherever the form is answered; each answer keeps it. It informs only.

## Prove it live

Submit `/contact` signed out: a row appears in `leads`, and `/forms/contact` shows the same form.
