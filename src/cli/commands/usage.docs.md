# Measure an Install

> Print how many bytes an install holds (its database and its stored files) with `sovrium usage`, without changing anything.

`sovrium usage` reads the install `sovrium start` would boot and prints two figures: database bytes and stored-file bytes. It writes nothing, so it is safe beside a live server.

```text
Usage: sovrium usage [config] [options]
```

```console
$ sovrium usage app.yaml
Database (sqlite): 24 KB
Files (local): 7 KB
```

`--json` prints the same figures as JSON. `--report <file>` writes that JSON to a file and prints nothing:

```json
{
  "database": "sqlite",
  "databaseBytes": 23580,
  "storage": "local",
  "filesBytes": 7300,
  "measuredAt": "2026-10-25T10:00:00.000Z",
  "unmeasured": []
}
```

## What is measured

| Install                     | `databaseBytes`                                     | `filesBytes`                                                          |
| --------------------------- | --------------------------------------------------- | --------------------------------------------------------------------- |
| SQLite (the default)        | The database file plus its write-ahead log, on disk |                                                                       |
| PostgreSQL (`DATABASE_URL`) | `pg_database_size` of the database the URL names    |                                                                       |
| Local storage               |                                                     | Every file under the storage directory; no link is followed           |
| S3 or database storage      |                                                     | The sizes Sovrium recorded for every stored file, summed in one query |

For S3, the figure is the sum of sizes Sovrium recorded, with no request to the bucket. An object another tool put in the bucket is not counted. A file whose record still names another store, such as one kept in the database before a move to S3, is counted. An upload still in progress is not. `storage` names the store measured: `local`, `s3` or `database`.

The environment is read as `sovrium start` reads it. With no storage variable, a SQLite install's files are under the data directory's `storage/`, and a PostgreSQL install's are in the database.

:::details When a figure cannot be measured

A figure Sovrium cannot read is `null`, never `0`. It is listed in `unmeasured` with a reason that carries no credential, and the command still succeeds with the other figure:

```json
{
  "database": "postgresql",
  "databaseBytes": null,
  "storage": "local",
  "filesBytes": 2048,
  "unmeasured": [
    {
      "figure": "databaseBytes",
      "reason": "the database could not be reached to measure its size (ERR_POSTGRES_CONNECTION_REFUSED)"
    }
  ]
}
```

- **Each figure times out after 15 seconds**, connection and query together. A database that never answers is reported as not measured.
- **A setting `start` refuses**, such as local storage with no `STORAGE_LOCAL_DIRECTORY`, is refused here too, naming the variable. Nothing is measured and the command exits 1.
- **A missing config file** exits 1.

:::

To measure another app on the same machine from an automation, use the `instance/usage` step.
