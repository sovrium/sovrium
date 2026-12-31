# Opening an Organization

> A new customer opens its own organisation when it signs up, or an administrator opens one for it, with the record that describes it.

Use when the person asks: "let each customer open its own space when it signs up", "only we create the customer accounts", "ask for the legal name when a client joins", "nobody should open more than three companies".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  allowSignUp: true
  organizations:
    creation: sign-up # her first one; staff (default) or members
    table: customers # one record describes each organisation
tables:
  - name: customers
    fields:
      - { id: 1, name: legal_name, type: single-line-text, required: true }
```

## Open one

- `POST /api/organizations` with `{ "name": "Harbour Office", "record": { "legal_name": "Harbour Office SAS" } }`: she becomes its owner and works in it.
- An administrator opens one for somebody else by adding `"owner": "<address of an existing account>"`. She works in it at once when she belongs to no other.
- A form of your app posting to `/api/organizations` asks by itself, after your own fields, for the values that record requires and has no default for.
- Sovrium draws a page to open one: **Organization Pages**.

## Constraints

- With `creation: sign-up`, her address must be verified and she must belong to no organisation yet. An administrator opens a further one for her.
- An `owner` address with no account answers `400` with the `reason` `no-account`, named in `errors` as `owner` in the administrator's language, and nothing is opened.
- `record` holds values of the `table` (`400` in an app that names none), judged with the sender's roles and an owner's; `create` on the table is not needed. A field she may not write answers `404`, a value a field or a rule refuses answers as the records API does: nothing is opened.
- A file named in `record` is one no record uses, that she uploaded in the organisation she works in now or in none; an administrator may also name one its owner uploaded in none. It becomes the new one's.
- `AUTH_ORGANIZATIONS_PER_PERSON` (no limit when unset) is the most organisations one person may belong to when she opens one. Opening one more answers `409`. A value that is not a whole number above zero stops the app from starting.

## Prove it live

Signed in with a verified address, `POST /api/organizations` answers `201`; `GET /api/organizations` then lists it with `"role": "owner"` and names it in `active`.
