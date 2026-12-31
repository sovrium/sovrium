# The Form Component

> `form` on a page edits the record the page shows; the same component also posts to your own endpoint, signs someone in or up, or places a form declared in `forms[]`.

Use when the person asks: "let me edit a client from its page", "make the notes field bigger", "hide the salary field from members", "let me clear a date I set by mistake".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: contacts
    fields: [{ id: 1, name: email, type: email }, { id: 2, name: notes, type: long-text }]
pages:
  - name: contact
    path: /contacts/:id
    components:
      - type: form
        dataSource: { table: contacts, mode: single, param: id } # the record to edit
        layout: two-column
        action: { type: crud, operation: update, table: contacts }
        fields:
          - { field: email, label: 'Email address' }
          - { field: notes, control: textarea } # several lines
```

<!-- sovrium:options type:form depth=3 -->

## Constraints on saving

- A page `form` never creates a row. To add a record, `add_page` with `pattern: form` makes a declared form: **Placing a Declared Form on a Page**.
- Saving sends only what changed and keeps the page where it is. Every list showing the record updates at once.
- A refused save keeps what was typed and gives the reason at the field.
- Every `design.components.form` part styles this form and a record sheet's form too. Reference: shadcn/ui Field.
- Other uses of `form`: **Endpoint Forms** (post to a URL you name), **Account Forms** (sign in, sign out), **Laying Out a Form** (sections, side labels, a sticky save bar), **Deleting a Record or Running an Automation from a Form**.

## Constraints on controls

- Each field takes the control its column edits with: a number input for a number, the date picker for a `date`, a Select for a `single-select`, checkboxes for a `multi-select`, a people picker for a `user`.
- `control: password` masks a text field; `control: textarea` gives it several lines; `control: switch` draws a `checkbox` column as a switch.
- Refused when the config is read: a `control` that cannot hold the column's values, such as `password` on an `integer`. Pick a control for that type.
- A field bound to a `user` column always draws the people picker. `options` and `optionsSource` do not apply there: `sovrium validate` and `sovrium start` warn, naming the page and the field. To narrow who can be picked, set `candidates` on the column.
- A `datetime` field reads and saves on its `timeZone`, else the operator zone (`SOVRIUM_TIMEZONE`), whatever the reader's browser zone. Saving without touching it keeps the same moment. Without a script, it is read on the same clock.

## Constraints on permissions

- A field the reader may not write gets no input, and saving leaves it as it was. A field she may not read is not named on her page; in a drawer of an app with no `auth`, one listed in `fields` that she may write is asked empty, and left empty it keeps the stored value.
- When she may not update the record at all, the form shows her fields disabled, with no save button.
- When she may not read the table, she gets no edit form at all, even if her role may update it.
- A write-only field is drawn empty with a Set or Not set helper. Leave it empty to keep the stored value.

## Constraints on clearing values

- An optional field left empty stays as it was. Press its **Clear** control, then save, to empty it.
- A file input left untouched keeps the stored file.
- Saving keeps exactly the links the picker shows. A link removed there is unlinked. Links to records the reader may not read are kept.
- A to-many relationship shows its count against `maxLinked`, such as "3 of 5 linked".

## Prove it live

Open `/contacts/<id>`, change the email and save: the page stays put, and a reload shows the new address.
