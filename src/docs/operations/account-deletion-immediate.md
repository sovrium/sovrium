# Deleting an Account at Once

> Two ways to erase an account with no grace period: the user's mailed confirmation link, and an administrator's Delete account.

Use when the person asks: "delete this user's account now", "users should confirm deletion by email", "turn off instant account deletion".

## Operation

No operation ships for this yet: edit the config below to turn the mailed link off.

## Keep only the seven-day window

```yaml
auth:
  strategies:
    - type: emailAndPassword
  immediateAccountDeletion: false # the mailed link answers 404
```

## By mailed link

With email configured, `POST /api/auth/delete-user` mails a confirmation link. Following it while signed in as that account erases the account at once and signs the browser out. The link works once, for 24 hours. The trail records `account.deletion.requested`, then `account.deletion.purged`.

## As an administrator

An administrator's Delete account erases the account at once, as fully as the person's own erasure. The console button and the endpoint behind it do the same:

```bash
curl -X POST -H "Cookie: <administrator session cookie>" -H 'Content-Type: application/json' \
  -d '{ "userId": "<account id>" }' https://app.example.com/api/auth/admin/remove-user
```

There is no grace period and nothing undoes it. The trail records `account.deletion.purged` with the administrator as its actor.

## Constraints

- With `auth.immediateAccountDeletion: false`, or without email, `POST /api/auth/delete-user` returns `404`.
- The last admin who can still sign in is refused with `409`, before any row in another database is touched.
- So is the only owner of an open organisation, by either way, and no link is mailed. A button of yours calling `/api/auth/delete-user` then opens the dialog described in **GDPR & Privacy**.
- A refused or failed erasure, from either way, leaves the account and its sessions as they were. Ask again; by mailed link, ask for a new link first.
- `500` with a message: the account was not erased. The message says whether rows in another database were.
- `503` saying the account was not erased: a table with `personalData` reads a database that could not be reached. Ask again after `Retry-After`. The server log names the connection.
- `504`, or a `503` saying the server did not answer in time: the erasure has not ended, and goes on. Look for the account a moment later, or ask again: both are safe. A link followed a second time answers `404`.
- An email never verified: the account is erased, and rows with that address in such a table stay. The trail records `account.erasure_elsewhere_skipped`.
- Upgrading from 0.29.1 or earlier: immediate deletion is on by default as soon as the new version starts. To keep only the seven-day window, add `auth.immediateAccountDeletion: false` after `sovrium update` (0.29.1 refuses the key), check it with `sovrium validate`, then restart.
- The confirmation email uses the `accountDeletion` template: review it if you customised it.

## Prove it live

`sovrium validate app.yaml` accepts the config; a call to `POST /api/auth/delete-user` then answers `404`.

## Next

- **GDPR & Privacy**: the self-service seven-day erasure.
- **What Erasure Removes**: what every route above deletes.
