# Organization Records for Staff

> The administrators of an app serving several customer companies read the records of every one, and see whose each record is.

Use when the person asks: "how do I see every customer's invoices?", "whose record is this?", "show me one customer's records only", "why can I not edit a customer's record in the console?".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  organizations: {} # nothing more: an administrator of the app reads them all
tables:
  - name: invoices
    fields: [{ id: 1, name: number, type: single-line-text }]
    permissions: { read: [admin, 'organization:member'], create: ['organization:member'] }
```

## Constraints

- An administrator in an organisation works in it in the pages and the API, and reads every one in the console. One in none reads them all, with each record's `organization`, and creates none.
- Beside those records, a list and a single record answer that administrator `organizations`: the name of each one by its id, `null` once erased. `?organization=<id>` keeps a list to one, `?organization=erased` to the erased ones; anyone else's is ignored.
- The console names the organisation of each record to every administrator, whichever one she works in: second in the list, and beside the record's title. A filter above the list finds an organisation by a part of its name and keeps the list, and the file **Download a copy** makes, to it or to the erased ones; the address keeps the choice.
- In the console an administrator reads the records of customer organisations and changes none: no New record, no Import, no row to select.
- Where the app asks its administrators for a passkey, a session opened with a password reads what her membership opens and no more: **Admin Passkeys with Customer Organizations**.

## Prove it live

Signed in as an administrator of no organisation, `GET /api/tables/invoices/records` lists the invoices of every one, each with its `organization`, and `organizations` names them. With `?organization=<id>`, it lists that one's alone.
