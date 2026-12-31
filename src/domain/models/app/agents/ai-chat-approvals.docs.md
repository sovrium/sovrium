# AI Chat Approvals

> Approving or rejecting a call an agent holds in the middle of a chat, who may decide which call, and how the buffered endpoint lists held writes.

Use when the person asks: "the assistant should ask me before it changes a record", "who can approve an email the assistant wants to send?", "the chat is waiting for my approval".

## Operation

No operation ships for this yet: edit the config below, then decide each held call in the chat.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - { id: 1, name: tickets, fields: [{ id: 1, name: subject, type: single-line-text }] }
agents:
  - name: support-agent
    role: member
    systemPrompt: You resolve tickets.
    tools: { tables: [tickets], actions: [record.update, email.send] }
pages:
  - { name: support, path: /support, components: [{ type: ai-chat, agent: support-agent }] }
```

A held call arrives as `tool_result` with `outcome: pending-approval` and an `approvalId`; the turn ends with `awaiting_input`. The person the turn answered decides, and the rest of the turn streams back:

```http
POST /api/ai/chat/approvals/{approvalId}
Content-Type: application/json

{ "decision": "approve" }
```

## Constraints

- Approved, the call runs as that person; rejected, the model is told.
- The chat shows `***` in place of a password, a write-only field or a credential header, whether the call waits or runs at once.
- In a chat these wait even when the agent's `approval` rule would not: a record write, unless the agent declares `approval: { mode: none }`; an email, a web request, or a file upload or deletion.
- The asker may only reject an email, web request or file call: `403` if she approves it without admin rights. Its `tool_result` then carries `rejectOnly: true`, and the chat shows Deny alone. An admin approves it on `/api/agents/{agent}/approvals/{id}/approve`.
- With `auth.passkeys.requireForAdmin` on, an admin has those rights once signed in with her passkey, never by password or API key.
- `404`: anyone but the person the turn answered, a second decision on the same call, or any decision after a restart (the paused turn lives in memory). After a restart the call still waits: decide it on `/api/agents/{agent}/approvals/{id}/approve`.
- `409`: the approval was decided on the agent's own routes, or timed out.
- `503`: the decision could not be saved. Nothing ran and the call still waits: decide again.
- An agent's email always goes from the server's sender, under the app's name, with no blind copy.
- An agent listing `code.runTypescript` cannot be reached from a chat at all.
- The agent's own approval rules: **Agent Permissions & Approval**.

## Constraints on the buffered endpoint

`POST /api/ai/chat` lists held writes in its reply instead. Confirm one on `POST /api/agents/{agent}/approvals/{id}/approve`, or `/reject`:

```json
{
  "pendingApprovals": [
    {
      "id": "apr_7",
      "tool": "record.update",
      "table": "tickets",
      "operation": "update",
      "expiresAt": "2026-12-04T10:00:00Z"
    }
  ]
}
```

## Prove it live

Ask the support chat to close a ticket: it shows the change and waits. Approve it, and the ticket reads as closed; reject it, and the ticket is unchanged.
