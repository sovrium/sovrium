# Adding a Child Record from Its Parent's Page

> Place a form on a parent's page that ties each new record to that parent with `inlinePrefill`, such as a ticket on a project's page.

Use when the person asks: "add a ticket from the project's page", "new task under this client", "the form should know which project it is for".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - name: projects
    fields: [{ id: 1, name: name, type: single-line-text }]
  - name: tickets
    fields:
      - { id: 1, name: title, type: single-line-text }
      - {
          id: 2,
          name: project_id,
          type: relationship,
          relatedTable: projects,
          relationType: many-to-one,
        }
      - { id: 3, name: reporter_id, type: user }
forms:
  - id: 1
    name: new-ticket
    title: New ticket
    access: { require: authenticated }
    submitTo: { table: tickets }
    fields: [{ kind: table-field, column: title }]
pages:
  - name: project-detail
    path: /portal/projects/:id
    dataSource: { table: projects, mode: single, param: id }
    components:
      - type: form
        formRef: new-ticket
        inlinePrefill:
          prefill: { project_id: $parent.id, reporter_id: $user.id }
          lockPrefill: true # hidden and not editable, still checked
```

<!-- sovrium:options InlinePrefillSchema -->

## Constraints

- It works on the page, in a tab panel or in a dialog.
- On submit, a parent that was deleted, is in the trash, or that the submitter may not read answers `422`, as one that never existed.

## Prove it live

Submit a ticket on `/portal/projects/1`: the new ticket's project is project 1 and its reporter the signed-in person.
