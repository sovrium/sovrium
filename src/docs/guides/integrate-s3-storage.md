# Store Sovrium files in S3-compatible storage

> Send Sovrium bucket uploads to any S3-compatible object store, hosted or self-hosted, with a handful of `STORAGE_S3_` environment variables.

Use when the person asks: "store uploads on S3", "use my MinIO for files", "the server disk is filling up with attachments".

## Operation

No operation ships for this yet: set the variables below where the server runs.

## Set the variables

```bash
export STORAGE_PROVIDER=s3
export STORAGE_S3_ENDPOINT=https://s3.example-region.amazonaws.com
export STORAGE_S3_BUCKET=my-app-files
export STORAGE_S3_REGION=eu-west-1
export STORAGE_S3_ACCESS_KEY_ID=<key>
export STORAGE_S3_SECRET_ACCESS_KEY=<secret>
# MinIO and other path-style endpoints only:
export STORAGE_S3_FORCE_PATH_STYLE=true
sovrium start app.yaml
```

Uploads go to the local disk by default. Your `buckets` config stays the same.

## Constraints

- Bucket permissions apply only to requests through Sovrium. Anyone who reaches the S3 bucket directly bypasses them.
- Keep the S3 bucket private: no public-read policy, no public ACLs. Sovrium serves files itself or through short-lived signed links.
- Give the access key only what Sovrium uses: `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject` and `s3:ListBucket` on that one bucket, and nothing on any other.
- Keep the secret key in the environment, never in the config file.

## Prove it live

Upload a file through an attachment field or a form; the object lands in your S3 bucket.

## Next

- **Buckets Overview**: declaring buckets, size limits and visibility.
- **Form File Uploads**: accepting uploads that write to a bucket.
- **Environment Variables: File Storage and Uploads**: the full storage variable set.
