# Move Files to a Renamed Store

> Carry the records of a renamed or copied file store to the one the server uses now, with `sovrium storage moved`.

Use when the person asks: "we changed the storage address, the files don't show anymore", "I copied the bucket to a new one", "I moved the uploads folder to another disk".

## Operation

After you rename an object store's endpoint, or copy a bucket into another, copy every file into the store the server uses now. Then name the old store, as `sovrium storage owed` prints it:

```console
$ sovrium storage moved s3:minio.atelier.example:9000/uploads --yes
Moved 3 files and 1 owed delete from s3:minio.atelier.example:9000/uploads to s3:storage.atelier.example/uploads.
The server's store, read from the STORAGE_* variables: s3:storage.atelier.example/uploads.
```

A local folder copied without its `.sovrium-store` file has no mark. Name the store its files came from, and the folder takes that mark:

```console
$ sovrium storage moved local:5c9e2f1a-7b3d-4e8a-9f6c-2d1b0a8e7f43 --yes
/srv/atelier/.sovrium/storage is now the store local:5c9e2f1a-7b3d-4e8a-9f6c-2d1b0a8e7f43.
```

- It needs no running server, reads the database and the `STORAGE_*` variables as the server does at boot, and prints no file name, key or credential.
- Every file record, owed delete and pending replace moves in one step. A delete owed on both stores is owed once.
- A server starting on an unmarked folder holding files of exactly one store does this by itself.

## Constraints

`moved` exits `1` and changes nothing when:

- no store is named;
- the store is the server's own, by its mark or any spelling of its directory;
- the `STORAGE_*` variables cannot be read, so the server's store is unknown;
- nothing is recorded on that store. The refusal lists the stores that have some;
- there is no terminal and no `--yes`;
- the store is of another provider, such as a folder and a bucket. Copy the files instead;
- the store is one no server can reach, such as `bytea` or `local:unknown-location`;
- an unmarked folder holds files of another store than the one named. The refusal names that store and its file count. Copy the `.sovrium-store` file from the folder those files came from, or keep only the named store's files.

## Prove it live

The audit log records `storage.store.moved`, and `sovrium storage owed` no longer lists the old store.
