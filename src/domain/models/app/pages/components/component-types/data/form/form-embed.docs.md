# Placing a Declared Form on a Page

> `formRef` places a form declared in `forms[]` on any page, so a page can add a record, with `inlinePrefill` filling in the record the page shows.

Use when the person asks: "add a form to create a task", "put the contact form on the pricing page", "add a task from the project page", "the new task should belong to this project".

## Operation

`add_page` with `pattern: form` declares a form that adds a record of the table, at its own address (`who: anyone` opens it to visitors):

```bash
sovrium op add_page --json '{"pattern": "form", "entity": "Tasks"}'
```

Placing that form on another page with `formRef` has no operation yet: edit the config.

## Config

```yaml
tables:
  - name: projects
    fields: [{ id: 1, name: name, type: single-line-text }]
  - name: tasks
    fields:
      - { id: 1, name: title, type: single-line-text }
      - {
          id: 2,
          name: project,
          type: relationship,
          relatedTable: projects,
          relationType: many-to-one,
          displayField: name,
        }
forms:
  - id: 1
    name: new-task
    title: New task
    submitTo: { table: tasks }
    fields: [{ kind: table-field, column: title }, { kind: table-field, column: project }]
pages:
  - name: project
    path: /projects/:id
    dataSource: { table: projects, mode: single, param: id }
    components:
      - { type: text, element: h1, content: Project }
      - type: form
        formRef: new-task
        props: { headingLevel: h3 } # the form title; h2 by default
        inlinePrefill:
          prefill: { project: $parent.id } # the record the page shows
          lockPrefill: true # the reader cannot change the project
```

## Constraints

- A page `form` with a `dataSource` never creates a row: adding a record always goes through a `forms[]` entry with `submitTo.table`.
- `formRef` draws the declared form's fields, steps and submit. Its title becomes an `<h2>`, so the page keeps its own `<h1>`. `props.headingLevel` picks `h1`, `h2` or `h3`.
- The row goes to the `submitTo` table, and to the Submissions inbox only with `submitTo.storeSubmission: true`.
- Use a `forms[]` entry for anything that takes something in: steps, conditions, spam protection, an opening window. Those are in **Forms Overview**, **Form Logic** and **Form Availability**.
- A signed-in reader is offered the form only when the bound table lets her create a record. A signed-out visitor gets it as the form's own page offers it.
- When she may not read the bound table, the form still asks every question it lists that she may answer, and names no other field.
- An embedded form fills its container. With two forms on a page, each control id starts with the form's name, as in `form-contact-field-email`.
- Its look by part: **Styling a Form by Part**.

## Prove it live

Open `/projects/<id>`, fill in "New task" and send: the task appears in `tasks` linked to that project, and the project field cannot be changed.
