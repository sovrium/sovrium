# Prefill from a Record or a Mailed Link

> Fill a form from the record a page shows with `inlinePrefill`, or tie a stranger's answer to a record through a key mailed to her.

Use when the person asks: "log an interaction from the person's page", "the form should already know which client", "ask a referee for a reference without giving her an account".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: people
    fields: [{ id: 1, name: full_name, type: single-line-text }]
    permissions: { fields: [{ field: full_name, read: all }] } # the form shows the name
  - name: interactions
    fields:
      - { id: 1, name: summary, type: long-text }
      - {
          id: 2,
          name: person,
          type: relationship,
          relatedTable: people,
          relationType: many-to-one,
          displayField: full_name,
        }
forms:
  - id: 1
    name: log-interaction
    title: Log an interaction
    submitTo: { table: interactions }
    fields: [{ kind: table-field, column: summary }, { kind: table-field, column: person }]
pages:
  - name: person-detail
    path: /people/:id
    dataSource: { table: people, mode: single, param: id }
    components:
      - type: form
        formRef: log-interaction
        inlinePrefill: { prefill: { person: $parent.id }, lockPrefill: true } # hidden on this page
```

## Constraints

- `inlinePrefill` reads the page's record with `$parent.<field>` or `$record.<field>`, and takes `$now`, `$user.<prop>` and `$param.<name>` (a page address parameter). It overrides only the keys it names. It works on the page, in a tab panel, a dialog or a reusable component, where a value may be an input each page fills: `person: $person` placed with `vars: { person: $parent.id }`.
- `lockPrefill` hides the fields on this page only; the form's own page shows them. To hold a link to the server's value, declare the field `hidden: true`.
- A hidden link from `$query` or `$param` accepts a record of the linked table the submitter may read, or, with `optionsSource`, a row that source offers. Any other record is refused like one that does not exist.
- A form declared in place on the page takes no `inlinePrefill`: place a declared form with `formRef`.
- A page left open after the submitter lost access to its record no longer files under it.

## Constraints on a mailed link

- Mail a stranger a key, never the record or anything built from it. A table with `primaryKey: { type: uuid, field: id }` draws a random id per row: the sending automation creates one and mails `/forms/reference?token={{<step>.result.id}}`.
- The form stores the key from `prefill: { link_token: $query.token }` in a hidden field.
- An automation on each new answer finds the links row whose id is the key, links the answer to its record, and deletes the answer when no row matches or the key is empty.
- Every visitor sees the same success page. Keep one links table per form, readable by the team alone.

## Prove it live

Submit the form on `/people/7`: the new interaction's `person` is person 7, and the field never showed.
