# Forget Owed File Deletes

> See the file deletes a server still owes, per store, with `sovrium storage owed`, and forget those of a store you emptied yourself with `sovrium storage forget-owed`.

Use when the person asks: "deleted files are still counted against the old bucket", "we retired the old storage, clean up what it still owes", "why does the app say some file deletes are pending?".

## Operation

A deleted file stays owed until its store confirms the delete; a store you retired keeps that count forever. The commands need no running server: they read the database and the `STORAGE_*` variables as the server does at boot, and print no file name, key or credential.

```console
$ sovrium storage owed
Owed file deletes, by store:

  s3:minio.atelier.example/old-uploads         2   another store: carried out once it is configured again
  local:5c9e2f1a-7b3d-4e8a-9f6c-2d1b0a8e7f43   1   configured: carried out by the next sweep
  local:unknown-location                       1   unreachable: delete these files yourself, then run sovrium storage forget-owed local:unknown-location
```

Delete the files from that store yourself first. Then name the store as `owed` prints it:

```console
$ sovrium storage forget-owed s3:minio.atelier.example/old-uploads --yes
Forgot 2 owed file deletes on s3:minio.atelier.example/old-uploads.
The server's store, read from the STORAGE_* variables: local:5c9e2f1a-7b3d-4e8a-9f6c-2d1b0a8e7f43.
```

`Usage: sovrium storage <owed | forget-owed <store> | moved <store> | transfer bytea> [options]`. A renamed or copied store: **Move Files to a Renamed Store** ([storage-moved](/en/docs/storage-moved)). Files kept in the database: **Move Files Out of the Database** ([storage-transfer-bytea](/en/docs/storage-transfer-bytea)).

## Reading `owed`

- A store is `local:` plus the id in its folder's `.sovrium-store` mark, or `s3:` plus its endpoint host and bucket. A local folder can also be named by its path, such as `local:/srv/atelier/.sovrium/storage`.
- `local:unknown-location` and `s3:unknown-location` hold deletes recorded before files remembered their store: no server can carry them out.
- With nothing owed, it prints `No file deletes are owed.` It exits `0` either way.
- `--json` prints `{ "stores": [{ "store": "…", "owed": 2, "state": "elsewhere" }] }`, with `state` `configured`, `elsewhere` or `unreachable`.

## Constraints

`forget-owed` exits `1` and changes nothing when:

- no store is named;
- the store is the server's own, by its mark or any spelling of its directory. Its deletes run at the next sweep;
- the `STORAGE_*` variables cannot be read, so the server's store is unknown;
- nothing is owed on that store. The refusal lists the stores that have some;
- there is no terminal and no `--yes`. A terminal asks first; `--yes` skips the question.

It removes only the deletes it read: one owed again while it ran stays owed. The last line names the store the command took for the server's, so a wrong environment shows.

## Prove it live

The audit log records `storage.owed-deletes.forgotten` with the store and count, and `sovrium storage owed` no longer lists that store.
