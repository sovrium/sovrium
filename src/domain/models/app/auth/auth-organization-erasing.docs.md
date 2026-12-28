# Erasing an Organization

> A closed customer organisation is deleted for good by an automation, on the delay you choose.

Use when the person asks: "delete a customer's data 30 days after they leave", "erase that client's data", "clean up closed accounts every night".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  organizations: {}
automations:
  - name: erase-closed-customers
    organizations: all # the three steps below are refused without it
    trigger: { type: cron, expression: '0 4 * * *' }
    actions:
      - name: closed
        type: auth
        operator: listOrganizations
        props: { status: closed, closedForDays: 30 }
      - name: each
        type: loop
        operator: each
        props:
          items: '{{steps.closed.organizations}}'
          actions:
            - name: erase
              type: auth
              operator: eraseOrganization
              props: { organization: '{{loop.item.id}}' }
```

## The three steps

- `listOrganizations` answers `organizations`, each with `id`, `name` and `closedAt`, and `count`. `status` is `open` by default; `closedForDays` needs `status: closed`. An erased one is never listed.
- `closeOrganization` ends all access, as its owner's own closing does. One already closed succeeds and keeps its first date.
- `eraseOrganization` deletes what a closed one holds. One already erased succeeds and changes nothing.

## What is deleted

- Its records in every table that is not shared, with their links, comments, history, shares and search entries.
- Its files and their stored bytes, its automation runs (of a job serving all: **Runs and Approvals per Organization**), form submissions, notifications, assistant conversations and the calls assistants made for it.
- Its members, invitations and the organisation. People keep their accounts, and still sign in.

## What stays

- The records of a table with `legalKeep`, with the files they name, for staff alone (**Records Kept by Law**).
- A signed document whose signing flow declares a retention still running, until that date.
- Its lines in the audit log, by its id alone. The last, `organization.erased`, names no person of it.

## Constraints

- The erase step fails on an open organisation, saying it must be closed first, and on an id no customer has. Nothing is deleted.
- A link another organisation's record still holds to an erased one is emptied, whatever its `onDelete`; that record stays. When the link is `required`, nothing is deleted: the step fails and names the table, the field and how many records hold it. Link those records elsewhere and run it again.
- Its files must be in the storage the app is set to use. When one is in another, or a stopped server left its replacement halfway there, nothing is deleted: the step fails and names that storage.
- A storage you gave up: delete its files there yourself, then run `sovrium storage forget-owed <store>`, after the next daily sweep for a replacement left halfway. The erasure takes your word for what was still owed there and does not look in it.
- A file the storage does not delete, or one still being stored or replaced, leaves the organisation closed: the step fails and says how many are left. Run it again to finish: it says so until the last file is gone. An upload or a replacement counts for fifteen minutes by default.
- Once an erasure has begun, nothing new is saved in that organisation: a step that writes there fails with `names an organisation that is being erased`. In a loop, set `continueOnItemError: true` to go on with the others. Webhook deliveries about its records stop, and a retry of one answers `404`.
- This holds after an erasure that left a file, until a later run finishes it. An erasure refused before it deleted anything changes nothing: jobs still write there.
- An erasure that stops halfway leaves it closed, its name and its people still stored, and nobody can work in it. The next one finishes.
- Staff erase one too: **Ending an Organization as Staff**. Nothing brings one back.

## Prove it live

Close an organisation, then trigger the automation with `closedForDays: 0`: `GET /api/admin/organizations?status=erased` lists it with no name, and its records answer `404`.
