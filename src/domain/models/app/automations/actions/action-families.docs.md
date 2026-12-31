# Action Families

> Every action family that reaches outside the run (records, files, documents, email, AI, accounts, other services, the machine) with its operators and the article that documents it.

Use when the person asks: "can an automation make a PDF", "which action sends an SMS or an email", "is there an action to invite a user", "what does the record family do".

## Operation

`add_automation` covers an email (`do: email`) or setting a detail of the record (`do: set`). Any other family: no operation ships for it yet, edit the config below.

## Config

```yaml
automations:
  - name: overdue-digest
    trigger: { type: cron, expression: 'every weekday at 9:00', timezone: Europe/Paris }
    actions:
      - { name: overdue, type: record, operator: list, props: { table: invoices } } # family record
      - name: tell
        type: email # family email
        operator: send
        props:
          {
            to: billing@riverside.example,
            subject: 'Overdue invoices',
            body: 'Invoices to chase today.',
          }
tables:
  - { name: invoices, fields: [{ id: 1, name: reference, type: single-line-text }] }
```

## Constraints on records and services

- `record`: create, read, list, update, delete, upsert, batchCreate, batchUpdate, batchDelete, batchUpsert, aggregate (**Record Actions**).
- `link`: create, update, delete (**Link Actions**). `comment`: create, list, update, delete, moderate (**Comment Actions**).
- `http`: request, get, post, put, patch, delete. `webhook`: send, response (**HTTP & Webhook Actions**).
- `connection`: call (**Connection Operations**).
- `calendar`: importIcs, exportIcs (**Calendar Actions**).
- `email`: send, suppress, stats. `analytics`: track (**Email & Notification Actions**). `notification`: create (**Notification Actions**).
- `ai`: generate, classify, extract, transcribe, agent (**AI Actions**).
- `auth`: createUser, assignRole, banUser, unbanUser, addToGroup, removeFromGroup, inviteUser, grantAccess, revokeAccess, listGrantees, registerOAuthClient, rotateOAuthClientSecret, deleteOAuthClient (**Auth Actions**).
- `sovrium`: validateConfig, validateBundle (**Validation & Schema Generation**).

## Constraints on files, browsers and the host

- `file`: upload, download, delete, copy, move, list, getMetadata, signUrl, generateCsv, parseCsv, parseXlsx, extractText, extractAudio, transformImage, compress (**File Actions**).
- `document`: generatePdf, generateImage, generateDocx, generateXlsx, convert (**Document Actions**).
- `pdf`: merge, split, pages, watermark, stamp, fillForm, inspect, fromImages (**PDF Actions**).
- `browser`: run (**Browser Actions**), agent (**Browser Agent**).
- `computer`: notify, keepAwake (**Computer Actions**). On in the desktop app; off on a server unless the operator enables it.
- `instance`: status, usage, start, stop, restart, apply, rollback, remove, health, logs, backup, restore, seed, engineInstall, enginePrune (**Instance Actions**). Off unless the host enables it.
- `app`: seed (**App Actions**). Off unless the host enables it.
- Families that move data inside the run (`data`, `state`, `filter`, `path`, `loop`, `flow`, `crypto`, `digest`, `date`, `automation`, `approval`, `delay`, `code`, `ref`): **Automation Actions Overview**.

## Prove it live

`sovrium automations test overdue-digest --input run.json` with `{ "trigger": {} }` lists the `overdue` step with the invoices it read, then the `tell` step.
