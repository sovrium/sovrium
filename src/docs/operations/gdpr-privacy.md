# GDPR & Privacy

> Signed-in users download their data, or schedule an irreversible hard delete with a seven-day grace period, without an operator.

Use when the person asks: "let users delete their account", "a customer asked us to erase their data", "how do users download their data", "the right to be forgotten".

## Operation

No operation ships for this: every app with sign-in has both endpoints.

## The two endpoints

Both act only on the session's user:

```bash
curl -H "Cookie: <session cookie>" https://app.example.com/api/account/export
curl -X POST -H "Cookie: <session cookie>" -H 'Content-Type: application/json' \
  -d '{ "confirm": true }' https://app.example.com/api/account/delete
```

`GET /api/account/export` returns the caller's data as JSON, for access and portability (Articles 15 and 20); **Exporting a User's Data** lists what it holds. `POST /api/account/delete` schedules the caller's erasure seven days out (Article 17).

## Erase an account

1. **Schedule.** `{ "confirm": true }` signs the user out everywhere, revokes the account's API keys, records `account.deletion.scheduled` and returns `202 Accepted`. Nothing is deleted yet. Cancelling does not bring the keys back.
2. **Cancel.** Within seven days, the user signs back in and sends `{ "cancel": true }`, which returns `200 OK`.
3. **Purge.** After seven days an hourly job hard-deletes the account and everything that is the user's, removes their identifier from other people's rows, and records `account.deletion.purged`. The startup log prints the minute the job runs. Open pages on a changed table read it again and receive nothing naming the user or their rows.

## A button on your own page

```yaml
- type: button
  label: Delete my account
  variant: destructive
  confirm: { title: Delete your account?, message: It is erased in seven days. }
  action: { type: fetch, method: POST, url: /api/account/delete, body: { confirm: true } }
```

In an app with `auth.organizations`, the only owner of an open organisation is refused with `409`, and this button opens a dialog instead of its `onError`. It names each organisation she must give another owner, or close, first. "Go to People" opens the page that places **Organization People**, working in that one. The button is absent when no page places it, or only at an address with a parameter. With several, the first whose `access` names an organisation role is used.

## Constraints

- A request with neither flag returns `400`.
- The last admin who can still sign in is refused with `409`.
- The dialog opens from a `button` with exactly this `url`, or `/api/auth/delete-user`. Any other caller reads the organisations in the answer.
- An API key cannot schedule or cancel an erasure: a request carrying one returns `404`.
- If the account due for erasure is the only one left that can administer the app, or the only owner of an open organisation, the hourly job leaves it, and its rows in outside tables, and records `account.deletion.deferred` once, with the reason. It is erased by the first run after someone else holds the admin role, or owns the organisation. Its owner can still cancel meanwhile.
- A write still under way when its author's account is erased answers `401` and stores nothing.
- Erasure removes rows for good; ordinary deletes elsewhere are recoverable. The only other hard delete is `DELETE /api/tables/:tableId/records/:recordId?permanent=true`, for admins only, on every table; anyone else gets `404`.
- Heap snapshots are outside erasure, and hold whatever personal data was in memory. Delete them once analysed, and include `heap-snapshots/` in your retention policy.

## Prove it live

After the seven days, the audit trail shows `account.deletion.purged` for the address, and signing in with it fails.

## Next

- **Deleting an Account at Once**: by mailed link, or by an administrator.
- **What Erasure Removes**: every table's verdict.
- **What Erasure Cannot Reach**: what is left to you.
- **Privacy by Default**: cookies, analytics and soft-deleted rows.
- **Activity Monitoring**: the audit trail.
