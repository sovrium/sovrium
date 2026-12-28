# Records Kept by Law

> The records the law makes you keep, such as invoices, outlive the customer organisation they belonged to, for staff alone, until their years are over.

Use when the person asks: "keep the invoices ten years even when the customer is gone", "erase the client but not the accounting", "how long are signed contracts kept".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  organizations: {}
tables:
  - name: invoices
    legalKeep: { years: 10, field: issued_on } # kept ten years from its own date
    fields:
      - { id: 1, name: number, type: single-line-text }
      - { id: 2, name: issued_on, type: date }
```

<!-- sovrium:options TableLegalKeepSchema -->

## Once the organisation is erased

- The records of the table stay, with the files they name. Staff read them and find them by a search; nobody changes or deletes them. Their comments, history and links to erased records go.
- Erasing the account of whoever filed one takes her name off it; the record and its files stay.
- Each is deleted, with its files, on the first day after its years, by the daily retention sweep at 03:30. An empty `field`, or none, counts from the closing date.

What is erased, and how to erase: **Erasing an Organization**.

## Constraints

- Refused beside `retention`, on a table of `sharedTables`, and on a `field` that is no date.
- Refused with a required link to a table keeping nothing. Declare `legalKeep` there too, or make the link optional.
- Refused with a required `user` field on the table: a person's account may be erased first. Make the field optional.

## Prove it live

Erase a closed organisation that has an invoice of this year: staff still find that invoice in the console, and its owner's next request finds nothing of the organisation.
