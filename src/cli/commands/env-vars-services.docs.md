# Environment Variables: File Storage and Uploads

> Store uploaded files on local disk, in PostgreSQL or in S3-compatible object storage, and cap how large uploads may grow.

Use when the person asks: "store files on S3", "use MinIO", "where do uploaded files go", "limit uploads to 10 MB".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart the server. Every service works with nothing set: files on local disk, email logged, extras off. Email, the MCP server, text messages and the other services are on their own pages (**Env Vars: Email**, **Env Vars: MCP Server**); error reporting, telemetry export, the Prometheus endpoint and `Server-Timing` are on **Env Vars: Observability**.

## Config

```bash
STORAGE_PROVIDER=s3
STORAGE_S3_ENDPOINT=https://s3.eu-west-3.amazonaws.com
STORAGE_S3_BUCKET=crm-files
STORAGE_S3_REGION=eu-west-3
STORAGE_S3_ACCESS_KEY_ID=<access key>
STORAGE_S3_SECRET_ACCESS_KEY=<secret key>
```

## Constraints on the provider

- `STORAGE_PROVIDER` (default auto): `s3`, `local` or `bytea` (PostgreSQL only). Unset selects PostgreSQL bytes on PostgreSQL, local files otherwise. The same config runs on local disk in development and object storage in production.
- `STORAGE_LOCAL_DIRECTORY` (default `<data dir>/storage`): the upload directory; required for `local`. Give it a folder of its own, never the project folder: `sovrium restore` refuses that.
- `STORAGE_S3_ENDPOINT`, `STORAGE_S3_BUCKET`, `STORAGE_S3_ACCESS_KEY_ID` and `STORAGE_S3_SECRET_ACCESS_KEY` are required for `s3`. `STORAGE_S3_REGION` defaults to `us-east-1`.
- `STORAGE_S3_FORCE_PATH_STYLE` (default `false`): `true` for MinIO and other path-style endpoints.

## Constraints on access and size

- `STORAGE_DEFAULT_ACCESS` (default `private`): `public` serves every stored file without authentication.
- `STORAGE_PUBLIC_PATHS`: comma-separated key prefixes served without authentication; literal prefixes only, wildcards refused at startup.
- `STORAGE_MAX_FILE_SIZE`: the per-file upload cap, in bytes. `STORAGE_MAX_TOTAL_SIZE`: the total stored-bytes cap, in bytes.
- `BUCKET_UPLOAD_TIMEOUT_MS` (default `600000`): the longest an upload may take to arrive in full; one still arriving after it answers `504`.
- `UPLOAD_SPOOL_MAX_BYTES` (default `536870912`): the most bytes uploads still arriving may hold on disk at once; a new upload past it answers `503` with `Retry-After`.
- `UPLOAD_SPOOL_DIR` (default: a private directory in `TMPDIR`): where uploads wait while they arrive; created private if missing, and the server refuses to start if another user can reach it.
- `STORAGE_TEMP_CLEANUP_AFTER` (default `86400000`): the age in milliseconds at which automation temp files become sweepable; `0` disables sweeping.

## Prove it live

Upload a file through a form, then list the bucket (`aws s3 ls s3://crm-files/`): the file is there, and its link in the app opens only for a signed-in reader.
