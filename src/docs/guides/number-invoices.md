# Number Invoices Without Gaps

> Give each invoice the next number when it is made final, so the numbers follow one another with no hole.

Use when the person asks: "my invoice numbers must follow each other", "start my invoices at 41".

An `autonumber` field numbers drafts too, so a deleted draft leaves a hole. Here an automation writes the number.

## Operation

No operation ships for this yet: edit the config below, both parts in one file.

## Config: the tables

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - name: invoices
    fields:
      - { name: number, type: integer }
      - { name: issued_at, type: datetime }
      - { name: status, type: single-select, options: [draft, finalising, final], default: draft }
      - { name: requested_at, type: datetime }
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: authenticated
      fields: [{ field: number, write: [admin] }]
    unique: [{ fields: [number] }]
    constraints:
      - { name: chk_only_final_is_numbered, check: "status = 'final' OR number IS NULL" }
      - { name: chk_final_is_numbered, check: "status != 'final' OR number IS NOT NULL" }
    rules:
      - name: made-final
        kind: transition
        field: status
        initial: [draft]
        allow: [{ from: draft, to: [finalising] }, { from: finalising, to: [final, draft] }]
        message: An invoice is made final from its draft.
      - name: final-invoice-kept
        kind: lock
        when: { field: status, operator: eq, value: final }
        blocks: [update, delete]
```

## Config: the automation

```yaml
automations:
  - name: number-invoice
    concurrency: { limit: 1 }
    trigger:
      type: record
      table: invoices
      events: [update]
      watchFields: [requested_at]
      condition:
        conditions:
          - { field: '{{trigger.data.record.status}}', operator: equals, value: finalising }
    actions:
      - name: last
        type: record
        operator: list
        props:
          table: invoices
          filter: { logic: and, conditions: [{ field: status, operator: equals, value: final }] }
          sort: [{ field: number, direction: desc }]
          limit: 1
      - name: makeFinal
        type: record
        operator: update
        props:
          table: invoices
          filter:
            logic: and
            conditions:
              - { field: id, operator: equals, value: '{{trigger.data.record.id}}' }
              - { field: status, operator: equals, value: finalising }
          data:
            number: '{{max 41 (add (default last.record.number 0) 1)}}' # 41: the first number
            issued_at: '{{now}}'
            status: final
```

## Constraints

- To make one final, a button or form writes `status: finalising` and `requested_at` (now) together.
- Keep `limit: 1`: with more, two runs can find the same number.
- A step that can fail (a PDF) goes before `makeFinal`: a run stopped there uses no number. Write `requested_at` again to retry.
- Lines in their own table need this rule: `{ name: lines-of-a-draft, kind: validate, require: { field: invoice.status, operator: eq, value: draft }, message: This invoice is no longer a draft. }`. It refuses a line added or moved in; a lock keeps those already there (**Table Rules**). A line saved just as the invoice leaves `draft` gets in first or is refused.
- An admin can still write any number with the final state. For the app alone: a role `numbering` (`auth.roles`) held by one account, `runAs: <its address>` on the automation (**Run Identity and Concurrency**), `write: [numbering]` on `number`, and this rule: `{ name: only-the-app, kind: transition, field: status, allow: [{ from: '*', to: [draft, finalising] }], exemptRoles: [numbering] }`.

## Prove it live

Send `{ "fields": { "status": "finalising", "requested_at": "2026-03-02T09:00:00Z" } }` to `PATCH /api/tables/invoices/records/<id>` for two drafts: they become `final`, numbered 41 and 42. Delete a third draft and make a fourth final: it is 43.
