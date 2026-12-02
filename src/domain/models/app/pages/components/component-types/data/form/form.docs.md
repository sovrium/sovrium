# The Form Component

> `form`: the form that works on data already inside the app: it edits the record a page shows, posts to an endpoint of your own, signs someone in or up, or places a form you declared in `forms[]`.

The page `form` works on data already in the app. It edits the record a page shows, posts to your own `endpoint`, signs someone in or up, or places a `forms[]` entry with `formRef`. Reference: shadcn/ui Field.

```yaml
tables:
  - name: contacts
    fields:
      - { name: email, type: email }
      - { name: notes, type: long-text }
pages:
  - name: Contact
    path: /contacts/:id
    components:
      - type: form
        dataSource: { table: contacts, mode: single, param: id } # the record to edit
        layout: two-column
        action: { type: crud, operation: update, table: contacts }
        fields:
          - { field: email, label: 'Email address' }
          - { field: notes, control: textarea }
```

Saving sends only what changed and keeps the page where it is. Every list showing the record updates at once. A refused save keeps what was typed and gives the reason at the field.

:::details A field bound to a `user` column

- It always draws the people picker.
- `options` and `optionsSource` do not apply there: `sovrium validate` and `sovrium start` warn, naming the page and the field.
- To narrow who can be picked, set `candidates` on the column.

:::

## Adding a record from a page

A page form never creates a row. Declare the form in `forms[]` with `submitTo.table`, then place it with `formRef`. A record page passes its own id with `inlinePrefill`.

```yaml
forms:
  - id: 1
    name: new-task
    title: New task
    submitTo: { table: tasks }
    fields:
      - { kind: table-field, column: title }
      - { kind: table-field, column: project }
pages:
  - name: Project
    path: /projects/:id
    dataSource: { table: projects, mode: single, param: id }
    components:
      - type: form
        formRef: new-task
        inlinePrefill:
          prefill: { project: $parent.id }
          lockPrefill: true # the reader cannot change the project
```

The row goes to `tasks`, and to the Submissions inbox only with `submitTo.storeSubmission: true`. Use a `forms[]` entry for anything that takes something in: steps, conditions, spam protection, an opening window.

## Embedding a declared form

`formRef` draws the declared form's fields, steps and submit. Its title becomes an `<h2>`, so the page keeps its own `<h1>`. `props.headingLevel` picks `h1`, `h2` or `h3`.

```yaml
pages:
  - name: Pricing
    path: /pricing
    components:
      - { type: text, element: h1, content: Pricing }
      - type: form
        formRef: contact
        props: { headingLevel: h3 }
```

A signed-in reader is offered the form only when the bound table lets her create a record. A signed-out visitor gets it as the form's own page offers it. When she may not read the bound table, the form still asks every question it lists that she may answer, and names no other field.

## The control for each field

Each field takes the control its column edits with: a number input for a number, the date picker for a `date`, a Select for a `single-select`, checkboxes for a `multi-select`, a people picker for a `user`. `control: password` masks a text field, and `control: textarea` gives it several lines.

:::details Fields a form refuses, hides or keeps

- A `control` that cannot hold the column's values, such as `password` on an `integer`, is refused when the config is read. Pick a control for that type.
- A field the reader may not write gets no input, and saving leaves it as it was. A field she may not read is not named on her page.
- When she may not update the record at all, the form shows her fields disabled, with no save button.
- When she may not read the table, she gets no edit form at all, even if her role may update it.
- A write-only field is drawn empty with a Set or Not set helper. Leave it empty to keep the stored value.

:::

:::details Clearing values and relationships

- An optional field left empty stays as it was. Press its **Clear** control, then save, to empty it.
- A file input left untouched keeps the stored file.
- Saving keeps exactly the links the picker shows. A link removed there is unlinked.
- Links to records the reader may not read are kept on save.
- A to-many relationship shows its count against `maxLinked`, such as "3 of 5 linked".

:::

## Deleting the record

Deleting the record a page shows returns the reader to the page they came from, else the parent path, else home. A « Deleted. » notice offers **Undo** until it is closed. Alt+T (Option+T on macOS) moves the focus to it.

:::details Delete edge cases

- A `permanent` or `purge` delete offers no Undo.
- A confirmation the delete declares is still asked first.

:::

## Running an automation

A form whose `action` runs an automation sends its fields as the run's input. It needs no `dataSource`: it draws each field that declares a `control`.

:::details Before the page's script has run

- Every form posts with `POST`, so values never land in the address.
- An edit form and a `forms[]` form work without the page's script. A toast declared on success shows once on return.
- An `endpoint` form, a sign-in or sign-up form, and an automation form keep their submit disabled until the script is ready.

:::

## Posting to your own endpoint

`endpoint` posts the fields as JSON to a URL you name. See **Endpoint Forms** for its controls and rules.

<!-- sovrium:options type:form depth=3 -->

## Related reading

- **Laying Out a Form**: sections, side labels, a sticky save bar, a main column and an aside, parts and the composer.
- **Endpoint Forms**: a form that posts to a URL you name.
