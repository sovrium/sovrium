# Storage Backends

> Where the bytes end up: an operator decision made entirely with environment variables, so one configuration file runs against local disk in development and an object store in production.

Use when the person asks: "store uploads on S3", "use MinIO for files", "keep files in the database", "where do uploaded files go?".

## Operation

No operation ships for this yet: set the environment variables below. They are operator settings, never keys of the app config.

## Config

```bash
STORAGE_PROVIDER=s3 # s3, local or bytea
STORAGE_S3_ENDPOINT=https://minio.example.com
STORAGE_S3_BUCKET=riverside-files
STORAGE_S3_ACCESS_KEY_ID=...
STORAGE_S3_SECRET_ACCESS_KEY=...
STORAGE_S3_REGION=eu-west-1 # us-east-1 when unset
STORAGE_S3_FORCE_PATH_STYLE=true # for MinIO, R2 and other non-AWS stores
```

| `STORAGE_PROVIDER` | Files live                                       | Suits                                 |
| ------------------ | ------------------------------------------------ | ------------------------------------- |
| `local`            | in `STORAGE_LOCAL_DIRECTORY`                     | development, one node, self-hosting   |
| `s3`               | in an S3-compatible store (AWS, MinIO, R2)       | production and several nodes          |
| `bytea`            | in PostgreSQL                                    | small files, one-database deployments |
| unset              | local disk on SQLite, the database on PostgreSQL | starting out                          |

## Constraints on starting

- Every backend supports uploads, downloads, deletes, signed URLs and image transforms.
- `s3` needs the first four `STORAGE_S3_*` variables above. Every bucket you declare shares this one store, so you never create a store per bucket.
- The server refuses to start on an unknown `STORAGE_PROVIDER`; the error lists `s3`, `local` and `bytea`.
- It refuses `bytea` on SQLite. It needs PostgreSQL.
- It refuses `local` without `STORAGE_LOCAL_DIRECTORY`, or with a directory the server cannot write. Leave the provider unset to use the default directory.
- It refuses `s3` with one of the four required variables missing, and names it.
- It refuses a local folder holding files from two different stores, and names both. Keep each store's files in its own folder.
- A local folder holds a hidden `.sovrium-store` file naming the store. Keep it with the files when you move, rename or remount the folder, and deletes and erasures keep reaching them.

## Constraints on a store that fails

- When the store does not answer, the server still starts and logs `Warning: [storage] S3 bucket "riverside-files" did not answer a reachability probe: …`, the line to alert on. Pages that never touch a file keep working; the first request that does answers `500` with a storage error code.
- A write to S3 is cut only when it stops moving for two minutes, never because a large file takes long, and within `BUCKET_UPLOAD_TIMEOUT_MS` in all. A cut write leaves nothing in the bucket and answers `504` (`GATEWAY_TIMEOUT`).
- A download answers `500` for an object whose bytes in the store grew past the size Sovrium recorded, because something else wrote to it.
- A download answers `500` for an object Sovrium has no record of, larger than 100 MiB.

## Prove it live

Start the server: it refuses with the variable's name when one is missing. Then upload a file with a session (`POST /api/buckets/system/files`, answered `201`) and find it in the S3 bucket, or under `STORAGE_LOCAL_DIRECTORY` for `local`.
