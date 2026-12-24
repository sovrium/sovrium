# GDPR & Privacy

> Self-service data export and account erasure: signed-in users download their data or schedule an irreversible hard delete with a seven-day grace period, with no operator involved.

Use when the person asks: "let users delete their account", "a customer asked us to erase their data", "how do users download their data", "the right to be forgotten".

## Operation

No operation ships for this: both endpoints are on in every app with sign-in.

## The two endpoints

Both act only on the caller, identified by the session:

```bash
curl -H "Cookie: <session cookie>" https://app.example.com/api/account/export
curl -X POST -H "Cookie: <session cookie>" -H 'Content-Type: application/json' \
  -d '{ "confirm": true }' https://app.example.com/api/account/delete
```

`GET /api/account/export` returns the caller's data as JSON, for the right of access and to data portability (Articles 15 and 20); **Exporting a User's Data** lists what it holds. `POST /api/account/delete` schedules the caller's erasure seven days out (Article 17).

## Erase an account

1. **Schedule.** `{ "confirm": true }` signs the user out everywhere, revokes the account's API keys, records `account.deletion.scheduled` and returns `202 Accepted`. Nothing is deleted yet. Cancelling does not bring the keys back.
2. **Cancel.** Within seven days, the user signs back in and sends `{ "cancel": true }`, which returns `200 OK`.
3. **Purge.** After seven days an hourly job hard-deletes the account and everything that is the user's, removes their identifier from other people's rows, and records `account.deletion.purged`. The startup log prints the minute the job runs. Open pages on a changed table read it again and receive nothing naming the user or their rows.

## Constraints

- A request with neither flag returns `400`.
- The last admin who can still sign in is refused with `409`.
- An API key cannot schedule or cancel an erasure: a request carrying one returns `404`.
- If the account due for erasure is the only one left that can administer the app, the hourly job skips it and records `account.deletion.deferred` once. It is erased by the first run after someone else holds the admin role. Its owner can still cancel meanwhile.
- Erasure physically removes rows, and nothing restores them. Ordinary deletes elsewhere are recoverable. The only other hard delete is `DELETE /api/tables/:tableId/records/:recordId?permanent=true`, reserved to admins on every table; a non-admin gets `404`.
- Heap snapshots are outside erasure: a snapshot holds whatever personal data was in memory when it was taken. Delete snapshots once analysed, and include `heap-snapshots/` in your retention policy.

## Prove it live

After the seven days, the audit trail shows `account.deletion.purged` for the address, and signing in with it fails.

## Next

- **Deleting an Account at Once**: the mailed link and the administrator's delete.
- **What Erasure Removes**: every table's verdict.
- **What Erasure Cannot Reach**: the residuals to act on yourself.
- **Privacy by Default**: cookies, analytics and soft-deleted rows.
- **Activity Monitoring**: the audit trail of deletion and access events.
