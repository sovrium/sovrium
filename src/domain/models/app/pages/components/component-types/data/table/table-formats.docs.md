# Formatting Grid Cells

> How a `table` column reads its values: the default per field type, `format`, renamed values, copy buttons, chip styles and `cellStyle` colour rules.

Use when the person asks: "show the amounts in euros", "write 'yesterday' instead of the full date", "colour an invoice red once it is overdue", "say 'To review' instead of draft".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: invoices
    fields:
      - { id: 1, name: number, type: single-line-text }
      - { id: 2, name: amount, type: decimal }
      - { id: 3, name: sent_at, type: datetime }
      - { id: 4, name: status, type: single-select, options: [draft, sent, overdue, paid] }
pages:
  - name: invoices
    path: /invoices
    components:
      - type: table
        dataSource: { table: invoices }
        columns:
          - { field: number, copyLabel: Copy number } # a copy button in each cell
          - { field: amount, format: currency }
          - { field: sent_at, format: relative-date } # yesterday, 3 days ago
          - field: status
            valueLabels: { draft: To review } # the record keeps draft
            badgeForm: outline-dot
            cellStyle: [{ when: { eq: overdue }, tone: error }]
```

## Constraints on default reading

- Without `format`, a cell reads by its field type: an amount in its currency, a date in the page language, an email or a phone number as a link, an option as its chip, a long text in as many lines as its row holds, the whole text on hover.
- Several values (linked records, options, list entries, files) read as one line of chips ending in « +N », which names the ones it hides; a phone row and the record sheet show them all.
- An empty cell reads as a muted dash.

## Constraints on `format`

Every format follows the page language; these read on an English page:

- `currency` `€48,500`, `percentage` `42%`, `compact` `12K`, `bytes` `1.5 KB`.
- `duration`: `180 ms`, `2 min 18 s`; seconds over a `duration` field, else milliseconds.
- `short-date` `Sep 22` (the year only when it differs), `long-date` `March 15, 2026`, `datetime` a date and time.
- `time` `18:00` or `6:00 PM` (the field's `timeFormat`), `time-ms` `14:03:07.512`.
- `relative-date` `yesterday`, `relative-time` `5 min. ago`, `day-relative-time` `Today 06:00`, `day-relative-time-seconds` adds seconds.
- `yes-no` `Yes` or `No`, `check-cross` `✓` or `✗`, `short-id` a long id cut to its first 8 and last 4 characters.

## Constraints on colours and chips

- `badgeForm` is `filled`, `outline` or `outline-dot`.
- `cellStyle` rules colour a cell when its value matches, comparing with `eq`, `neq`, `in`, `notIn`, `contains`, `gt`, `lt`, `gte`, `lte`, `isEmpty` or `isNotEmpty`.
- A rule's `tone` (`success`, `warning`, `error`, `muted`) also colours the chip or link inside the cell, which a `className` cannot reach.
- Refused: a rule with neither `tone` nor `className`.

## Prove it live

Open `/invoices`: the amount reads with a currency sign, the sent date reads "yesterday" or "3 days ago", a draft invoice reads "To review", and an overdue one is red.
