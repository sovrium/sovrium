# Linked Records in a List

> Read a link's label beside its key, embed the linked records in one read, and list the records a link field offers on a form.

Use when the person asks: "show the customer's name, not its id", "get each order with its lines in one call", "which contacts can I pick for this deal", "the API returns 30 instead of Zoom".

## Operation

On `GET /api/tables/:tableId/records`: a field with a `displayField` carries its label under `_display`; `?labels=channel:name` asks for another field of the related table; `expand` embeds linked records under `_expanded`; `offeredFor=<table>.<field>` lists what a link with a `selection` offers; `named=<field>:<text>` lists the records whose field contains the text and answers which one has exactly that name.

```bash
curl -b cookies.txt "http://localhost:3000/api/tables/orders/records?expand=customer,lines"
curl -b cookies.txt -G http://localhost:3000/api/tables/contacts/records \
  --data-urlencode 'offeredFor=deals.contact' --data-urlencode 'recordId=42' --data-urlencode 'values={"company":7}'
```

## Constraints on labels

- `{ "id": "7", "fields": { "channel": 30 }, "_display": { "channel": "Zoom" } }`. A `user` or audit field carries the account's name, or its email.
- A label is left out when you may not read its field in the related table, or read it masked; the key stands alone. An administrator and a `revealTo` role get it whole.
- A linked record in the trash gives no label, even with `includeDeleted`, as for a record that does not exist.
- A pair naming a field that is not a link, or a column the related table lacks, is ignored. An account id that names no account shows the id.

## Constraints on `expand`

- One record (or `null`) for a link to one, a list of at most 100 for a link to many. The single-record read takes it too.
- At most 10 fields; more is refused with `400`. One level deep: embedded records keep their own links as keys. `fields` trims the record, not the expansion.
- At most 1,000 records from one related table through links to many; later lists are cut, while `fields` still lists every id.
- Each embedded record follows its own table's permissions: a row you may not read is left out; a link into a table you may not read is ignored, as is a name that is not a link.
- A trashed related record is never embedded. A relationship you may read only through a record grant or a read password may be left out.
- The view records route does not take `expand`; use the list route with `?view=`.

## Constraints on `offeredFor`

- It lists the same records a write of the link accepts. `values` holds what the form has typed so far, `recordId` the record being edited.
- `404`, one body for all: a table you may not read, a field that is no such link, a link without a `selection` or one you may not write, a `recordId` you may not read.
- `values` that are not a JSON object, a value over 1,000 characters or a list over 500 values answer `400`.
- A selection value found in neither `values` nor the record is blank, and a condition on it matches nothing.

## Constraints on `named`

- `named` in the answer is `{ "id": "26", "name": "Nordic Timber" }`, or `null` when no record you may read, among those `filter` and `offeredFor` admit, has that name. It is looked up in the whole table, not in the page.
- Capitals and accents are set aside, any other sign counts. A name you read masked, or not at all, is never answered.
- It comes with the first page only. No field or no text answers `400`. The view records route does not take it.

## Prove it live

`?expand=customer` answers each order with `_expanded.customer.fields.name`; `?expand=` with 11 names answers `400`.
