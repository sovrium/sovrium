# Runs and Approvals per Organization

> In an app serving several customer companies, the people of a company read its runs and answer its approvals, and no other's.

Use when the person asks: "can one client see another's runs?", "who gets the approval email?", "both owners of the customer must approve", "who may retry a customer's run?".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  organizations: {}
automations:
  - name: approve-visit
    trigger: { type: manual, requiredRole: 'organization:member' }
    actions:
      - name: ask
        type: approval
        operator: request
        props:
          approvers: [member] # those of the run's organisation
          message: Approve the visit?
          require: all
          decideByEmail: true
```

## Constraints

- An organisation's people list and answer the approvals of its runs, and read no other's (`404`). Staff read every run and approval; only staff answer one raised by an automation with `organizations: all`.
- The key of an administrator limited to one organisation reads that one's runs alone, in the console's run history and counts too. It starts only those again: for a run of another, or of none, the retry and the bug report answer `404`, and nothing starts.
- Erasing an organisation empties the runs of an `organizations: all` automation that read its records: steps, statuses and times stay, values go. A total over every organisation, what an agent read across them, and the list `auth/listOrganizations` answers cannot be told apart: that run can be emptied at the erasure of any organisation, one with no record there included. One waiting for an approval or a delay is cancelled. To keep the figures of a nightly report, save them in a record of a shared table; to keep its approval, ask before the total.
- One case may keep a value of an organisation erased since. The run had read it, waited (a delay, an approval) and gone on; its server stopped before its end; and while the app closed it, the database failed or the server stopped again. What the step after the wait stored may then stay in the run; what it read before the wait is removed. After an erasure, look in the run history for a run that had waited and reads `Interrupted: the server stopped during this run`. It is deleted once older than `SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS` (90 days unset). Nothing deletes one run alone; a shorter window deletes all the ended runs older than it, at the next daily sweep.
- An approval's email and its reminders reach those who may answer, and nobody else: a listed address of another organisation receives nothing. Each answers from its links with the role she holds then, staff included; one who left the organisation finds nothing.
- `require: all`, `majority` or a number counts those who may answer: the approvers belonging to the run's organisation and the staff named, never a role's holders in another. A run of no organisation counts staff alone.
- A request raised on a record of a shared table is listed to the people of the organisation whose run asked, and to staff.
- A request on whole tables with `lock: true` freezes the records of the organisation that asked. The others still write there, and each may have its own request waiting. A shared table is frozen for everybody.
- A call an AI agent holds for approval is listed and decided the same way. Once approved, it runs in the organisation it was asked in, as the person who asked.

## Prove it live

As someone of one organisation, start `approve-visit`: `GET /api/automations/approvals` lists its request to her colleagues. As someone of another, the list leaves it out and `GET /api/automations/runs/{runId}` answers `404`.
