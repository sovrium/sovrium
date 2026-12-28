# Upgrade from 0.51: accounts and erasure

> What deleting an account removes in Sovrium 0.52.0, what it answers, and the few things of earlier deletions a person looks at once.

Use when the person asks: "is everything gone when I delete an account?", "deleting a user answers 503", "what is left of the people we deleted before the update?", "a run lost its values".

## Operation

No operation ships for this yet: list the accounts deleted so far, with an administrator's session.

```bash
curl -H "Cookie: $ADMIN_SESSION" 'https://app.example.com/api/admin/audit-log?action=account.deletion.purged'
```

## Upgrading from 0.51: deleting an account

- The automation runs listed in **What Erasure Removes** are emptied: steps, statuses and times stay, values go. One of them that waits is cancelled. Replaying an emptied run answers `409`: trigger the automation again.
- The same is done after the first start for accounts deleted earlier, then daily.
- An account deleted at once, by a mailed link or by an administrator, takes its rows in outside tables that declare `personalData` with it. When such a database cannot be reached, the answer is `503` and the account stays: ask again after `Retry-After`.
- When such a table is slow, the request may be answered `503` (mailed link) or `504` (administrator) before the work ends; the erasure goes on. Look for the account a moment later, or ask again, which is safe. An index on `lower(<email column>)` keeps it fast.
- An address she never verified keeps its rows in outside tables: delete them there.
- A request still under way when its author's account is deleted answers `401`: `This account no longer exists. Nothing was saved.`

## What a deletion leaves

- The name of a deleted file stays in the file field of another person's record. The file is gone.
- Her account's id stays where an automation wrote it in a text or JSON field. It leads to no account.

## Look once at earlier deletions

- **Outside tables.** For each account deleted at once before 0.52.0, rows with its address may remain in tables that declare `personalData`. In the audit log these are the `account.deletion.purged` entries whose actor is an administrator, or that follow `account.deletion.requested`. The entry keeps the address. Delete the rows in that database, unless the address belongs to somebody new.
- **AI activity** recorded under an address the person had already changed.
- **Approval requests** that kept an approver's address from before it was tied to an account.
- **Automation runs** that name an account an administrator removed before 0.51.0, or an erasure before 0.9.0. They leave with the retention window.

## Prove it live

Send a form that starts an automation, signed in with a test account, then delete that account: the run stays in the history, without its values.
