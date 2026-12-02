# Forget Owed File Deletes

> See the file deletes a server still owes, per store, with `sovrium storage owed`, forget those of a store you emptied yourself with `sovrium storage forget-owed`, carry the records of a renamed or copied store to the one the server uses with `sovrium storage moved`, and carry the files kept in the database to the store the server uses with `sovrium storage transfer`.

A deleted file stays owed until its store confirms the delete. A store you retired keeps that count forever. These commands list owed deletes, drop them, or move them to a store's new name.

```text
Usage: sovrium storage <owed | forget-owed <store> | moved <store> | transfer bytea> [options]
```

They need no running server. They read the database and the `STORAGE_*` variables as the server does at boot, and print no file name, key or credential.

## `sovrium storage owed`

```console
$ sovrium storage owed
Owed file deletes, by store:

  s3:minio.atelier.example/old-uploads         2   another store: carried out once it is configured again
  local:5c9e2f1a-7b3d-4e8a-9f6c-2d1b0a8e7f43   1   configured: carried out by the next sweep
  local:unknown-location                       1   unreachable: delete these files yourself, then run sovrium storage forget-owed local:unknown-location
```

A store is `local:` plus the id in its folder's `.sovrium-store` mark, or `s3:` plus its endpoint host and bucket. A local folder can also be named by its path, such as `local:/srv/atelier/.sovrium/storage`. `local:unknown-location` and `s3:unknown-location` hold deletes recorded before files remembered their store: no server can carry them out.

With nothing owed, it prints `No file deletes are owed.` It exits 0 either way. `--json` prints `{ "stores": [{ "store": "…", "owed": 2, "state": "elsewhere" }] }`, with `state` `configured`, `elsewhere` or `unreachable`.

## `sovrium storage forget-owed <store>`

Delete the files from that store yourself first. Then name the store as `owed` prints it:

```console
$ sovrium storage forget-owed s3:minio.atelier.example/old-uploads --yes
Forgot 2 owed file deletes on s3:minio.atelier.example/old-uploads.
The server's store, read from the STORAGE_* variables: local:5c9e2f1a-7b3d-4e8a-9f6c-2d1b0a8e7f43.
```

A terminal asks first; `--yes` skips the question. The last line names the store the command took for the server's, so a wrong environment shows. The audit log records `storage.owed-deletes.forgotten` with the store and count.

## `sovrium storage moved <store>`

After you rename an object store's endpoint, or copy a bucket into another, copy every file into the store the server uses now. Then name the old store:

```console
$ sovrium storage moved s3:minio.atelier.example:9000/uploads --yes
Moved 3 files and 1 owed delete from s3:minio.atelier.example:9000/uploads to s3:storage.atelier.example/uploads.
The server's store, read from the STORAGE_* variables: s3:storage.atelier.example/uploads.
```

Every file record, owed delete and pending replace moves in one step, recorded as `storage.store.moved` in the audit log. A delete owed on both stores is owed once.

A local folder copied without its `.sovrium-store` file has no mark. Name the store its files came from, and the folder takes that mark:

```console
$ sovrium storage moved local:5c9e2f1a-7b3d-4e8a-9f6c-2d1b0a8e7f43 --yes
/srv/atelier/.sovrium/storage is now the store local:5c9e2f1a-7b3d-4e8a-9f6c-2d1b0a8e7f43.
```

A server starting on an unmarked folder holding files of exactly one store does this by itself.

## `sovrium storage transfer bytea`

Your app kept its files in the database, and you have since set `STORAGE_PROVIDER` to `s3` or `local`. Stop the server, then carry the files over:

```console
$ sovrium storage transfer bytea --yes
Transferred 163 files (43.2 MB) from the database to s3:storage.atelier.example/uploads.
The server's store, read from the STORAGE_* variables: s3:storage.atelier.example/uploads.
```

Each file is written to the server's store, read back and checked. Then its record moves and the database drops its copy. If the run stops, run it again: it resumes. The audit log records `storage.store.transferred` with the counts.

PostgreSQL gives the freed space back to the disk after a `VACUUM`.

:::details When `forget-owed` and `moved` refuse

Both exit 1 and change nothing when:

- **no store is named**;
- **the store is the server's own**, by its mark or any spelling of its directory. Its deletes run at the next sweep;
- **the `STORAGE_*` variables cannot be read**, so the server's store is unknown;
- **nothing is owed or recorded on that store**. The refusal lists the stores that have some;
- **there is no terminal and no `--yes`**.

`moved` also refuses:

- **a store of another provider**, such as a folder and a bucket. Copy the files instead;
- **a store no server can reach**, such as `bytea` or `local:unknown-location`;
- **an unmarked folder holding files of another store** than the one named. The refusal names that store and its file count. Copy the `.sovrium-store` file from the folder those files came from, or keep only the named store's files.

`forget-owed` removes only the deletes it read: one owed again while it ran stays owed.

`transfer` exits 1 and changes nothing when:

- **a server is running** on the install. Stop it with `sovrium stop`;
- **the `STORAGE_*` variables cannot be read**. The refusal names the variable;
- **the server's store is the database**. Set `STORAGE_PROVIDER` first;
- **the source is not `bytea`**. For another store, copy its files, then run `sovrium storage moved`;
- **no file is kept in the database**;
- **there is no terminal and no `--yes`**.

A file that fails its check stays in the database, and the command exits 1 with the count.

:::
