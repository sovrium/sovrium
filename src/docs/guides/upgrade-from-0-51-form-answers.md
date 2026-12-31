# Upgrade from 0.51: form answers to look at

> A query that changes nothing and lists the form answers naming a file somebody else stored, for a person to judge once after the move to Sovrium 0.52.0, and what to do about passwords typed in a form.

Use when the person asks: "which form answers name a file that is not the sender's?", "do I have old form rows to check after 0.52?", "our form asks for a password".

## Operation

No operation ships for this yet: run the query on the app's database. Sovrium 0.52.0 checks new answers and leaves the old ones as they are. An app whose forms take no file has nothing to look at.

```sql
SELECT s.submitted_at, s.form_name, s.id AS submission, s.submitter_user_id AS sender,
       f.uploaded_by_id AS uploader, f.created_at AS stored_at, f.bucket, f.key,
       s.linked_record_table, s.linked_record_id
FROM system_form_submissions s
JOIN system_file_storage_metadata f
  ON CAST(s.data AS TEXT) LIKE '%' || replace(f.key, ' ', '%') || '%'
WHERE f.uploaded_by_id IS NULL OR s.submitter_user_id IS NULL
   OR f.uploaded_by_id <> s.submitter_user_id
ORDER BY s.submitted_at;
```

Save it as `answers.sql`. On PostgreSQL, write `system.form_submissions` and `system.file_storage_metadata` for the two tables.

```bash
sqlite3 -readonly .sovrium/database.db < answers.sql
PGOPTIONS='-c default_transaction_read_only=on' psql "$DATABASE_URL" -f answers.sql   # on PostgreSQL
```

## Reading the result

- `stored_at` within seconds of `submitted_at`: the file came with the answer. Nothing to do. Answers sent signed out are listed for this reason.
- `stored_at` well before: the answer names a file that was already stored. Ask whether its sender was meant to have it: a file of a public bucket, or one her role may download, is fine.
- The query cannot decide for you. A role or a bucket rule that changed since looks the same.

## Upgrading from 0.51: a password typed in a form

- A password somebody types in an ordinary question stays in her submission like any answer, even when the run it starts shows `***`. Whoever may read the submissions reads it.
- Do not ask for one: let the automation invite the person with `auth/inviteUser`, and she chooses it herself.
- For those already sent, have the password changed, then remove it from `data` in the submission's row and from the record the form wrote.

## Constraints

- A form with `storeSubmission: false`, or embedded in a page without `storeSubmission: true`, keeps no answer to list. Look at the file column of the table it fills.
- An answer whose file was deleted since is not listed.
- To withdraw a file, clear it in the record `linked_record_table` and `linked_record_id` name. An administrator's clear also deletes the file when nothing else names it: to keep the file, clear it as a person who may not delete it.

## Prove it live

As a signed-in person, send a form with a file of your own, then run the query: your answer is not listed.
