# Ending an Organization as Staff

> An administrator reads one customer organisation of the app, and closes or erases it herself, in the console or over HTTP.

Use when the person asks: "this customer has left, close and delete it", "who still has access to that customer's space?", "why does it ask for my passkey again?", "it says it was not erased, what do I do?".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  passkeys: { requireForAdmin: true } # optional: ending one then asks for the passkey again
  organizations: {}
```

In the console, open **Organisations**, then the organisation. The same acts over HTTP:

- `GET /api/admin/organizations/<id>/members?limit=&offset=`: its people, owners first, with the true `total`. `limit` is 1 to 100, 50 when left out; `page`, from 1, stands in for `offset`. Each has a `nameLabel`, her name or her address, and `mayBecomeOwner`, true while the organisation is open and nobody owns it.
- `POST /api/admin/organizations/<id>/close` with `{ "name": "Harbour Office" }`: what **Closing an Organization** does. It answers `closedAt`.
- `POST /api/admin/organizations/<id>/erase` with the same body: what **Erasing an Organization** does. It answers `{ "status": "erased" }`.

To name an owner where nobody is one: `PATCH /api/organizations/<id>/members/<memberId>` with `{ "role": "owner" }`.

## Constraints

- `name` is its display name, typed again. Another text answers `400` and changes nothing: the organisation may have been renamed, so read its name again.
- An administrator signed in: an API key and a connected assistant get `404` on the three routes, whoever they act for. A read-only administrator (`admin-viewer`), signed in too, reads the list, one organisation and its people, and gets `404` on closing and erasing. `record` and `recordId`, the record describing an organisation, are null for one who may not read its table.
- With `passkeys: { requireForAdmin: true }`, a session opened with a password gets `404` on all of them. Closing and erasing answer `403` with the `reason` `passkey-needed` unless she signed in with her passkey in the last five minutes. The console asks for it and goes on by itself. Over HTTP, sign in with the passkey again, then repeat the request.
- Closing one already closed answers its first date; erasing one already erased answers the same again. Neither writes a second line in the audit log.
- Refused for another name, for the passkey or for an erasure that does not finish, `message` says what to do, in the administrator's language.
- Erasing goes on when she leaves the page, however long it takes. The page reads "Name erased" once it is over; asking again meanwhile does no harm.
- The audit log keeps `organization.closed` and `organization.erased`, with the administrator who did it.

## Constraints on an erasure that does not finish

- It answers `409`, with one of four words as its `reason`.
- `open`: close it first. Nothing was deleted.
- `linked`: records of other organisations are linked to its own, by a link their table requires. `message` names the tables and the fields. Link them to a record of their own organisation, then erase again. Nothing was deleted.
- `store-out-of-reach`: its files are in a storage, named, that the settings in force do not reach. Use the storage settings those files were stored with, then erase again. Nothing was deleted.
- `files-left`: its records are deleted, but some files are not: the storage did not delete them, or a server is still storing or replacing them. Its name and its people stay until those files are gone. Erase again later to finish.

## Prove it live

Signed in as an administrator, close one by its name: its page reads Closed with the date, and offers to erase it. Erase it: the page reads "Name erased", and `GET /api/admin/organizations?status=erased` lists it with no name.
