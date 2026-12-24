# An Approval Inbox

> A page where each approver sees the automation requests waiting for her decision, with Approve and Reject on each row.

Use when the person asks: "a page where managers approve requests", "show me what is waiting for my approval", "approve or reject from a list", "see the requests I already decided".

## Operation

No operation ships for this yet: edit the config below.

## Config

`GET /api/automations/approvals` lists only the approval requests the signed-in person may resolve. Bound to a table, it is each approver's inbox:

```yaml
pages:
  - name: approvals
    path: /approvals
    components:
      - type: table
        props: { id: approvals-inbox }
        dataSource:
          system:
            {
              endpoint: /api/automations/approvals,
              rowsKey: approvals,
              idKey: approvalId,
              query: { status: pending },
            }
        columns:
          - { field: message, label: Request }
          - { field: automationName, label: Workflow }
          - type: actions
            actions:
              - label: Approve
                action:
                  type: fetch
                  method: POST
                  url: /api/automations/runs/$record.runId/approvals/$record.approvalId/approve
                  onSuccess: { type: toast, message: Approved }
              - label: Reject
                action:
                  type: fetch
                  method: POST
                  url: /api/automations/runs/$record.runId/approvals/$record.approvalId/reject
                  onSuccess: { type: toast, message: Rejected }
        emptyMessage: Nothing waiting for you
```

## Constraints

- The grid reads itself again once a request is decided from it, so the row leaves it.
- `status: approved` or `rejected` lists decided requests instead of pending ones.
- The list holds only the requests the signed-in person may resolve; another approver's requests never reach her.
- The endpoint is read with the visitor's own credentials, so a visitor who is not signed in sees the empty state.

## Prove it live

Run an automation that waits for an approval, then open `/approvals` as its approver: the request is listed; **Approve** shows the toast `Approved` and the row leaves the grid.
