# Record Access, Submissions and Signatures API

> Admin reads that say who can do what with one record, list a form's submissions with their runs, and list signing requests without exposing signers.

Use when the person asks: "who can see this client's record", "which automations ran after this form was sent", "list the contracts waiting for a signature", "can a member delete this invoice".

## Operation

No operation ships for this yet: these are reads over HTTP with an admin session.

```bash
curl -H 'Cookie: <admin session>' http://localhost:3000/api/admin/tables/invoices/records/42/access
```

## Constraints on record access

- `GET /api/admin/tables/:table/records/:recordId/access` has one `roles` row per declared role, highest first. `grants` adds one row per person granted the record, on a table listed in `auth.scopeTables`.
- Each row gives `read`, `update` and `delete` as `yes`, `no` or `depends`, plus `readableFields` and `writableFields`. `depends` means the answer turns on who reads, and `condition` says why.
- It names roles, fields and people, never a value. Only an administrator reads it; a missing table or record answers `404`.
- The MCP tool `{app}_admin_record_access_read` answers the same body.

## Constraints on form submissions

- `GET /api/admin/forms/:form/submissions` adds to each row's `_admin` the `submitter` (absent when anonymous), the `linkedRecord`, the `runCount` and an `answersPreview`, whose values read `•••` until revealed.
- One submission's read adds its `_admin.runs`. `GET /api/admin/automations/runs?submissionId=` lists the same runs.

## Constraints on signing requests

- `GET /api/admin/signatures` lists every signing request, newest first, as `{ requests, query }`. A row names its `id`, `flow`, `table`, `recordId`, `record` (`contracts · 12`), `status`, signers on one line, `sentAt`, and once ended `endedAt` and `keepUntil`. `?q=` searches the flow, record and signer names.
- A row never carries a signer's address, phone, link or code. Open one request, its evidence and its export at `/api/signatures/requests/:requestId`, `/evidence` and `/export`.
- A console reader sees exactly the requests whose record she can list in its table; any other request is left out and its page answers `404`. Every console tier, read-only included, may call it.
- An administrator reads every request's evidence and export, even when the record is gone.
- The MCP tool `{app}_admin_signature_requests_list` answers the same body.

## Prove it live

On `invoices` record 42, the access read's `roles` row for `member` says `delete: no` when only admins may delete, and the row's drawer on `/_admin/records/:table`, opened on `invoices`, shows the same on its Access tab.
