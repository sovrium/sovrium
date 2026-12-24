# What Erasure Removes

> Every table that references a user gets one verdict when an account is erased: deleted, shed, scrubbed or kept.

Use when the person asks: "what happens to a deleted user's records", "is the audit trail erased too", "does deleting an account remove their files".

## Operation

No operation ships for this: erasure runs from **GDPR & Privacy** or **Deleting an Account at Once**.

## Trigger it

```bash
curl -X POST -H "Cookie: <session cookie>" -H 'Content-Type: application/json' \
  -d '{ "confirm": true }' https://app.example.com/api/account/delete
```

Erasure covers every table that references a user, not only the sign-in tables. Each table gets one verdict, and the build fails if a new one is left unclassified.

## Deleted: the user's own data

- Identity, sessions, credentials, second factors, API keys and OAuth tokens; organization and team rows; invitations she sent and those addressed to her address. Erasure also deletes any sign-in link still pending for the person's address.
- Authored records, and the records the config cascades from them (`onDelete: 'cascade'`); form submissions, with their analytics events under `analytics.profile: full`, and the bookings those made, each in the table it was made in.
- Comments and read state, including comments left as a guest under the user's address in any letter case; grants the user holds; favourites and recent items; the address's mailing-list suppressions; connection tokens.
- AI conversations, facts, allowance spending, tool calls and activity.
- Every file the user uploaded, on every storage provider.
- The activity feed, webhook deliveries about the user or their records, and what is drawn from the records erasure removes: their operator search and AI index entries, their AI field statuses and proposals, and their translation memory.

## Shed, scrubbed and kept

- **Shed**, the row belongs to someone else, so only the user's identifier goes: grants the user issued to others, short links they published, shared connections; automation pauses, approval decisions and run starters; user fields, last-editor and deleted-by stamps in other people's records, with the lookups and formulas that read them; moderator stamps on other people's comments, and the audit trail's actor id and email.
- **Scrubbed**: an automation run that read the user's records, or was handed a value by such a run, keeps its steps and timings but loses its trigger data, step inputs, outputs, errors and logs. It is marked "values erased" and leaves the operator search. A run still waiting for an approval is scrubbed at the first start after it ends.
- **Kept**: the audit trail. The user's entries stay, without their id or email, and `account.deletion.purged` keeps the erased address in its metadata as proof the erasure happened.

## Prove it live

After the purge, the audit trail lists `account.deletion.purged` with the address in its metadata, and the user's records are gone from every table.

## Next

- **What Erasure Cannot Reach**: files and values to delete yourself.
- **Soft Delete and Restore**: the recoverable tombstone model erasure bypasses.
