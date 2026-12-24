# Agent Activity Entries

> What the app's AI agents did, and the human decisions on the actions they queued for approval, as they appear in the activity log.

Use when the person asks: "what did the AI agent change", "who approved the agent's action", "show the agent's activity on invoices", "which actions did I reject".

## Operation

Nothing to enable: `GET /api/activity` carries `entries` beside `activities`.

```bash
curl -b cookies.txt "http://localhost:3000/api/activity?page=1&pageSize=20"
```

## Constraints

- An approval decision (`approval.approved` or `approval.rejected`) carries `approvalId`, `agentName` and the deciding `actor`. A non-admin sees the decisions she made and those on runs she started.
- An agent action carries `agentName`, an `actor` of type `agent`, `targetTable` and, when known, `recordId`. A non-admin sees it as she would see that record.
- An action with no row id is left out on a table with a row-level rule that applies to her.
- An action that touched no table is shown to whoever started its run. A scheduled run has no starter.
- An admin sees every entry.

## Prove it live

Approve an action an agent queued, then read `GET /api/activity`: `entries` holds an `approval.approved` entry with your account as `actor` and the agent's `agentName`.
