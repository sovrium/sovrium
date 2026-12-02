# Storage Backends

> Where the bytes end up: an operator decision made entirely with environment variables, so one configuration file runs against local disk in development and an object store in production.

The operator picks where uploaded files live with `STORAGE_PROVIDER`. Leave it unset and files go to local disk on SQLite, or into the database on PostgreSQL.

```bash
STORAGE_PROVIDER=local # s3, local or bytea
STORAGE_LOCAL_DIRECTORY=/var/lib/sovrium/uploads
```

Every backend supports uploads, downloads, deletes, signed URLs and image transforms.

| `STORAGE_PROVIDER` | Files live                                       | Suits                                 |
| ------------------ | ------------------------------------------------ | ------------------------------------- |
| `local`            | in `STORAGE_LOCAL_DIRECTORY`                     | development, one node, self-hosting   |
| `s3`               | in an S3-compatible store (AWS, MinIO, R2)       | production and several nodes          |
| `bytea`            | in PostgreSQL                                    | small files, one-database deployments |
| unset              | local disk on SQLite, the database on PostgreSQL | starting out                          |

## S3 and compatible stores

```bash
STORAGE_PROVIDER=s3
STORAGE_S3_ENDPOINT=https://minio.example.com
STORAGE_S3_BUCKET=my-app-files
STORAGE_S3_ACCESS_KEY_ID=...
STORAGE_S3_SECRET_ACCESS_KEY=...
STORAGE_S3_REGION=eu-west-1 # us-east-1 when unset
STORAGE_S3_FORCE_PATH_STYLE=true # for MinIO, R2 and other non-AWS stores
```

The first four variables are required. Every bucket you declare shares this one store, so you never create a store per bucket.

:::details When the server refuses to start

- An unknown `STORAGE_PROVIDER`. The error lists `s3`, `local` and `bytea`.
- `bytea` on SQLite. It needs PostgreSQL.
- `local` without `STORAGE_LOCAL_DIRECTORY`, or with a directory the server cannot write. Leave the provider unset to use the default directory.
- `s3` with one of the four required variables missing. The error names it.
- A local folder holding files from two different stores. The error names both. Keep each store's files in its own folder.

:::

:::details When the store does not answer

The server still starts and logs a warning, which is the line to alert on:

```text
Warning: [storage] S3 bucket "my-app-files" did not answer a reachability probe: …
```

Pages that never touch a file keep working. The first request that does answers `500` with a storage error code.

A write to S3 is cut only when it stops moving for two minutes, never because a large file takes long, and within `BUCKET_UPLOAD_TIMEOUT_MS` in all. A cut write leaves nothing in the bucket and answers `504` (`GATEWAY_TIMEOUT`).

:::

:::details Moving a local folder

The folder holds a hidden `.sovrium-store` file naming the store. Keep it with the files when you move, rename or remount the folder, and deletes and erasures keep reaching them.

:::

:::details When a download answers `500`

- An object whose bytes in the store grew past the size Sovrium recorded, because something else wrote to it.
- An object Sovrium has no record of, larger than 100 MiB.

:::
