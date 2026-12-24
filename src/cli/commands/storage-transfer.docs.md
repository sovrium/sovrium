# Move Files Out of the Database

> Carry the files your app kept in its database to the S3 or local store the server now uses, with `sovrium storage transfer bytea`.

Use when the person asks: "the database is huge because of the uploads", "move our files to S3", "we switched storage to a folder, bring the old files over".

## Operation

Your app kept its files in the database, and you have since set `STORAGE_PROVIDER` to `s3` or `local`. Stop the server, then carry the files over:

```console
$ sovrium storage transfer bytea --yes
Transferred 163 files (43.2 MB) from the database to s3:storage.atelier.example/uploads.
The server's store, read from the STORAGE_* variables: s3:storage.atelier.example/uploads.
```

- Each file is written to the server's store, read back and checked. Then its record moves and the database drops its copy.
- If the run stops, run it again: it resumes.
- PostgreSQL gives the freed space back to the disk after a `VACUUM`.
- Other storage commands: **Forget Owed File Deletes** ([owed-file-deletes](/en/docs/owed-file-deletes)).

## Constraints

`transfer` exits `1` and changes nothing when:

- a server is running on the install: stop it with `sovrium stop`;
- the `STORAGE_*` variables cannot be read: the refusal names the variable;
- the server's store is the database: set `STORAGE_PROVIDER` first;
- the source is not `bytea`: for another store, copy its files, then run `sovrium storage moved`;
- no file is kept in the database;
- there is no terminal and no `--yes`.

A file that fails its check stays in the database, and the command exits `1` with the count.

## Prove it live

The audit log records `storage.store.transferred` with the counts, and `sovrium usage` now reports `Files (s3)` or `Files (local)` with the transferred bytes.
