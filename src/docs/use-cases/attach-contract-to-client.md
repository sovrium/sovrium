# Attach a contract to each client

> Keep one or more files, such as signed contracts, on each record, readable only by the team.

Use when the person asks: "attach the signed contract PDF to each client", "store documents with each record", "upload files to a customer".

## What it means

The files live in a private bucket (`contracts`). A `multiple-attachments` field on `clients` holds the client's files. Who uploads and downloads is the bucket's `permissions`.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
buckets:
  - name: contracts
    maxFileSize: 20971520 # 20 MB
    allowedMimeTypes: [application/pdf, image/png, image/jpeg]
    permissions: { upload: [admin, member], download: [admin, member], delete: [admin] }
tables:
  - name: clients
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
      - { id: 2, name: contracts, type: multiple-attachments, bucket: contracts }
    permissions:
      { read: [admin, member], create: [admin, member], update: [admin, member], delete: [admin] }
```

## Engine features

- **Buckets Overview**: private by default, limits and `permissions`.
- **Attachment Fields**: `multiple-attachments` and its `bucket`.
- **Bucket Permissions** (`buckets/buckets-permissions`): upload, download, delete.

## Prove it live

`sovrium validate` passes. In the console, a client record offers an upload on Contracts; signed out, the file's address answers `404`.

## When they say it's wrong

- "Only one file per client": `type: single-attachment`.
- "Only PDFs": `allowedMimeTypes: [application/pdf]`.
- "Keep the files on S3 storage": the operator sets the storage variables (**Storage Backends**).
