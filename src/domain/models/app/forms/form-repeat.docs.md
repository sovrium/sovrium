# Repeating Groups

> Ask the same questions once per row, such as one per attendee, and write each row as a linked record with a `repeat` field.

Use when the person asks: "register several attendees in one form", "add up to five children", "one line per item ordered".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - name: registrations
    fields: [{ id: 1, name: company, type: single-line-text }]
  - name: attendees
    fields:
      - { id: 1, name: full_name, type: single-line-text }
      - { id: 2, name: email, type: email }
      - {
          id: 3,
          name: registration,
          type: relationship,
          relatedTable: registrations,
          relationType: many-to-one,
        }
      - { id: 4, name: created_by, type: created-by } # rows erased with the respondent's account
forms:
  - id: 1
    name: team-signup
    title: Register your team
    submitTo: { table: registrations }
    fields:
      - { kind: table-field, column: company }
      - kind: repeat
        name: attendees
        label: Attendees
        rowLabel: Attendee
        table: attendees
        link: registration
        maxRows: 5 # 10 by default, 50 at most
        fields:
          - { kind: table-field, column: full_name, label: Full name }
          - { kind: table-field, column: email, label: Email }
```

<!-- sovrium:options RepeatFieldSchema -->

## Constraints

- The form needs `submitTo.table`; each row becomes a record of the child table linked by `link`.
- One refused row refuses the whole submission, and nothing is stored.
- A row's attachment field takes the key of a stored file the sender may download, within the column's types, size and number. A file sent inside a row is refused.
- A row cannot hold a condition, a calculation or another group.
- Refused: a group beside `editAfterSubmit`, in `results`, a calculation, a quote or a condition.
- In an app with accounts, the child table needs a `created-by` field.
- `width` is refused inside a repeating group.

## Prove it live

Add three attendees and send: three `attendees` rows link to the new registration.
