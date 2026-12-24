# Job application with a CV upload

> A public form where candidates apply and upload a CV, stored privately with their application.

Use when the person asks: "candidates apply and upload their CV", "a form with a file upload", "collect applications with a PDF".

## What it means

The CV is a file, kept in a private bucket (`applications`) and linked to the record by a `single-attachment` field. The form question bound to that field shows a file picker.

## Config

```yaml
buckets:
  - name: applications
    maxFileSize: 10485760 # 10 MB
    allowedMimeTypes: [application/pdf]
tables:
  - name: candidates
    fields:
      - { id: 1, name: full_name, type: single-line-text, required: true }
      - { id: 2, name: email, type: email, required: true }
      - {
          id: 3,
          name: cv,
          type: single-attachment,
          bucket: applications,
          allowedFileTypes: [application/pdf],
        }
    permissions: { read: [admin], create: all, update: [admin], delete: [admin] }
forms:
  - id: 1
    name: apply
    title: Apply to Riverside Studio
    path: /apply
    submitTo: { table: candidates }
    fields:
      - { kind: table-field, column: full_name }
      - { kind: table-field, column: email }
      - { kind: table-field, column: cv, label: Your CV (PDF), required: true, dropZone: true }
```

## Engine features

- **Buckets Overview**: a private bucket and its limits.
- **Attachment Fields**: `single-attachment` and `allowedFileTypes`.
- **Form File Uploads**: the file question, `dropZone`, and why a file is refused.

## Prove it live

`sovrium validate` passes. On `/apply`, a PDF uploads and the record shows it; a `.docx` is refused.

## When they say it's wrong

- "Accept Word files too": add `application/vnd.openxmlformats-officedocument.wordprocessingml.document` in both lists.
- "Keep the files on S3 storage": the operator sets the storage variables (**Storage Backends**).
