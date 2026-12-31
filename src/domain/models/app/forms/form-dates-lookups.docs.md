# Form Dates, Lookups & Autofill

> How a form reads and stores dates and times, starting a relationship field on a named record, and the browser's autofill hints.

Use when the person asks: "the meeting time is stored an hour off", "preselect the Temps product", "stop the browser filling in a colleague's email", "first name should autofill".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: products
    fields: [{ id: 1, name: name, type: single-line-text }]
  - name: orders
    fields:
      - {
          id: 1,
          name: product,
          type: relationship,
          relatedTable: products,
          relationType: many-to-one,
          displayField: name,
        }
      - { id: 2, name: meeting_at, type: datetime, timeZone: Europe/Paris }
forms:
  - id: 1
    name: order
    title: Order
    submitTo: { table: orders }
    fields:
      - kind: table-field
        column: product
        defaultValue:
          { lookup: { table: products, where: { field: name, operator: eq, value: Temps } } }
      - { kind: table-field, column: meeting_at }
      - { kind: standalone, name: first_name, inputType: short-text, autocomplete: given-name }
      - { kind: standalone, name: colleague_email, inputType: email, autocomplete: 'off' }
```

## Constraints on dates

- A `datetime` field starts at its value's wall-clock reading in the field's `timeZone`, else the app's. A typed reading is stored as the instant it means there: 09:00 typed in Paris on 4 November is stored as `08:00Z`.
- A reading in a `local` zone sent with no zone is read in `SOVRIUM_TIMEZONE`: a form posted without its script does not know the visitor's zone.
- An impossible reading such as 30 February is stored as typed.
- The offset is the one in force at that instant: a November meeting reads 10:00 in Paris even when opened in summer.
- A skipped reading moves forward by the skipped hour; a repeated one is the earlier instant.
- Automations receive an ISO instant ending in `Z`; a `date` column receives the day alone.

## Constraints on lookups and autofill

- `lookup` is resolved each time the form is served; the first match (lowest id) is chosen; no match leaves the field empty. Only a row the visitor may be offered is found.
- Refused: a `lookup.table` that is not the table the column points at, or a column that is not a relationship.
- An email, phone or link field carries the matching autofill hint; `autocomplete` names another, `off` turns it off.
- Refused at load: a value outside the HTML standard's autofill details. A `password` control gets no hint unless you name `current-password` or `new-password`.

## Prove it live

Open `/forms/order`: Temps is preselected, and typing 09:00 on 4 November stores `08:00Z`.
