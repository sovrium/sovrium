# Relational Fields

> The three relational field types (relationship, lookup and rollup) that link tables and derive data without duplicating it, and the `relationship` field itself.

Use when the person asks: "link each invoice to its client", "a project has several team members", "each person has mentors", "show the client's name, not its number".

## Operation

`add_field` with `kind: link` and `linksTo` writes a `relationship` to one record (`many-to-one`):

```bash
sovrium op add_field --json '{"entity": "Invoices", "name": "Client", "kind": "link", "linksTo": "Clients"}'
```

A link to many records, `displayField`, a `lookup` and a `rollup` have no operation yet: edit the config.

## Config

```yaml
tables:
  - name: customers
    fields: [{ id: 1, name: name, type: single-line-text }]
  - name: orders
    fields:
      - {
          id: 1,
          name: customer,
          type: relationship,
          relatedTable: customers,
          relationType: many-to-one,
          displayField: name,
        }
  - name: people
    fields:
      - {
          id: 1,
          name: mentors,
          type: relationship,
          relatedTable: people,
          relationType: many-to-many,
        } # a self link
```

<!-- sovrium:options RelationshipFieldSchema -->

- A `lookup` reads a field through the link: **Lookup Fields**.
- A `rollup` totals one across many linked records: **Rollup Fields**. A `count` counts them: **Count & Autonumber Fields**.
- A cap on links per record, or a narrower list of choices: **Link Capacity and Choices**.

## Constraints

- A link value is the related record's id as a string: `"1"`, or `["1", "2"]` for many-to-many.
- `displayField` names the related field that stands for a linked record: the grid shows `Zoom`, not the key `30`. Filtering, sorting and editing still use the key. Only readers of that related field see the label; others see the key.
- A link is optional unless `required: true`, so two tables may link each other: write the first record with its link empty, then close the loop.
- Refused at load: a `relatedTable` the config does not declare, and a loop in which every link says `required: true`.
- A link to a row the writer may not read fails as a link to a missing row; one such id refuses a whole many-to-many list.
- An update's many-to-many value adds links: `["2"]` on `["1", "3"]` leaves three. An empty list or `null` removes every link the writer may read. To drop one, clear the field, then send the links to keep.
- A link to many records is left out for a reader the related table refuses, never shown as empty; otherwise it lists only the linked records she may read.
- The viewer defaults leave link fields out. `narrowToReadable: true` on a link to many shows a viewer the linked records she may read; `validate` refuses it on a link to one.
- A self link runs one way: Ada among Katherine's mentors does not list Katherine among Ada's.

## Constraints on many-to-many link tables

- Two many-to-many fields to the same table keep separate links. The related table's field back mirrors the one named by `reciprocalField`, or the only many-to-many each way.
- Links live in a table named from the two tables, source first (`people_people`), one column per end (`person_id`; `related_person_id` for a self link). Renaming the table carries the links.
- With two or more fields to one table, each field gets its own link table named after it (`articles_sources_featured`). Renaming such a field under its id carries its links.
- Refused: a link table name already taken, or two that read alike once PostgreSQL cuts them to 63 characters.
- Upgrading from a version that stored two such fields in one link table: the first start copies every link to each field and warns, naming the table, fields and count. Remove the links that do not belong.

## Prove it live

`sovrium op where_is --json '{"query": "client"}'` names the Client link on Invoices; the invoice list shows the client's name.
