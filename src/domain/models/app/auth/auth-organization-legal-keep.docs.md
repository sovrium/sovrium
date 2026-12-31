# Records Kept by Law

> The records the law makes you keep, such as invoices, outlive the account of whoever filed them, and the customer organisation they belonged to, until their years are over.

Use when the person asks: "keep the invoices ten years even when the customer is gone", "erase the client but not the accounting", "an assistant left, are her supplier bills deleted", "how long are signed contracts kept".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  organizations: {} # only in an app serving several organisations
tables:
  - name: invoices
    legalKeep: { years: 10, field: issued_on } # kept ten years from its own date
    fields:
      - { id: 1, name: number, type: single-line-text }
      - { id: 2, name: issued_on, type: date }
```

<!-- sovrium:options TableLegalKeepSchema -->

## Once the account of whoever filed it is erased

- In an app without organisations, a record of a table with `legalKeep` stays, with its files, when the account that filed it is erased. Only the name goes.
- An empty `field`, or none, counts from that day, so the record stays.
- A record whose years are over goes with the account, like any other, unless a kept record still links to it. Nothing is deleted on the date itself.
- A link from a kept record to a record deleted with the account is emptied.

In an app with organisations, every record she filed stays with its organisation, with or without `legalKeep`, except in a table of `sharedTables`.

## Once the organisation is erased

- The records of the table stay, with the files they name. Staff read them and find them by a search; nobody changes or deletes them. Their comments, history and links to erased records go.
- Each is deleted, with its files, on the first day after its years, by the daily retention sweep at 03:30. An empty `field`, or none, counts from the closing date.

What is erased, and how to erase: **Erasing an Organization**.

## Constraints

- Refused in an app with no `auth`, beside `retention`, on a table of `sharedTables`, and on a `field` that is no date.
- Refused with a required link to a table keeping nothing. Declare `legalKeep` there too, or make the link optional.
- Refused with a required `user` field on the table: a person's account may be erased first. Make the field optional.
- Once an erasure took a name off a record, the app no longer starts with `legalKeep` removed: the empty `created-by` field stops the migration. Put the key back.

## Prove it live

Erase an account that filed an invoice of this year: the invoice and its scan are still there, and its `created-by` field is empty. Erase a closed organisation that has one: staff still find it in the console, and its owner's next request finds nothing of the organisation.
