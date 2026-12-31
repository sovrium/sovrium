# Creating Records from a Link Picker

> Let a link's picker create the record a search did not find, and cap how many records a multi-valued link may hold.

Use when the person asks: "add a new company straight from the order if it isn't there", "create the tag while I'm typing it", "a post can have at most five tags", "stop people linking too many records".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: companies
    fields: [{ id: 1, name: name, type: single-line-text, required: true }]
  - name: tags
    fields: [{ id: 1, name: name, type: single-line-text }]
  - name: posts
    fields:
      - {
          id: 1,
          name: company,
          type: relationship,
          relatedTable: companies,
          displayField: name,
          allowCreate: true,
        }
      - id: 2
        name: tags
        type: relationship
        relatedTable: tags
        relationType: many-to-many
        displayField: name
        allowMultiple: true
        maxLinked: 5 # the API refuses a sixth link too
```

## Constraints

- A `relationship` column is a record picker in a grid cell, a form and the grid's add-row.
- `allowCreate` lets the picker create the record from what was typed and link it. It posts the typed text to the related table's `displayField`, under that table's rules. If the table requires another column, the create is refused naming it.
- A role that may not create in the related table sees no create option.
- Creating is offered only when no record of that name exists among those the reader may read and the link offers, in the whole table, and only once the search for the text typed has answered. The record that has the name is listed first.
- Two names are the same whatever their capitals and accents (`École` is `ecole`); any other sign counts, so `C#` may be created where `C` exists.
- Where the link sets `allowCreate`, the grid, a record sheet and an edit form offer to create the record typed, by its name, to a reader who may add one. It is created at once and stays if the form is abandoned. A form in `forms[]` never offers it.
- At `maxLinked` the search closes. A write past the cap is refused by the API, naming the field.
- On a form, ArrowDown and ArrowUp move through suggestions, Enter picks one without sending the form, and Escape closes the list.

## Prove it live

In the `posts` grid, type a company name no record has into the `company` cell and pick the create option: `GET /api/tables/companies/records` lists the new company. A `PATCH` setting six `tags` is refused, naming `tags`.
