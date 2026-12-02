# Store Sovrium files in S3-compatible storage

> Send Sovrium bucket uploads to any S3-compatible object store, hosted or self-hosted, with a handful of `STORAGE_S3_` environment variables.

Uploads go to the local disk by default. Switch to a hosted S3 service or your own MinIO with environment variables; your `buckets` config stays the same.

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

## Keep the bucket private

Bucket permissions apply only to requests through Sovrium. Anyone who reaches the S3 bucket directly bypasses them.

- **Keep the S3 bucket private**: no public-read policy, no public ACLs. Sovrium serves files itself or through short-lived signed links.
- **Give the access key only what Sovrium uses**: read, write, delete and list objects (`s3:GetObject`, `s3:PutObject`, `s3:DeleteObject`, `s3:ListBucket`) on that one bucket, and nothing on any other.
- **Keep the secret key in the environment**, never in the config file.

## Verify

Upload a file through an attachment field or a form; the object lands in your S3 bucket.

## Next

- **Buckets Overview**: declaring buckets, size limits and visibility.
- **Form File Uploads**: accepting uploads that write to a bucket.
- **Environment Variables**: the full storage variable set.
