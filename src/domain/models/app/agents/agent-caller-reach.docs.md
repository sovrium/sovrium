# Agent Reach per Caller

> How an agent is reached, and why it never shows a person more than she may read: in a chat it acts as her, alone it acts as its role.

Use when the person asks: "can staff see salaries by asking the assistant?", "the agent has admin rights, can a member use them through the chat?", "who can see the conversations people had with the agent?".

## Operation

`set_access` decides what an agent may reach in a chat, since it follows the person's permissions there:

```bash
sovrium op set_access --json '{"entity": "Invoices", "can": "see", "who": "roles", "roles": ["admin", "member"]}'
```

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - id: 1
    name: invoices
    fields: [{ id: 1, name: amount, type: currency, currency: EUR }]
    permissions: { read: [admin, member] }
agents:
  - name: billing-agent
    role: viewer # its reach alone; in a chat it acts as the person
    systemPrompt: You answer questions about invoices.
    tools: { tables: [invoices], actions: [record.list] }
```

An agent is reached from an `ai-chat` component, from `POST /api/agents/{name}/chat`, on its schedule, from an automation's agent action, or as a widget on another website. Every caller, and every route that reads an agent back, must pass its `permissions`. Its own schedule is not a caller.

## Constraints in a chat

- Its tools read and write only what she may, as her, whatever the agent's `role`: a viewer-role agent answering an admin reaches what the admin reaches.
- Rows must pass her row-level read rules. Trashed rows are never read.
- Only fields she may read are offered. Filtering or sorting on another field is refused, with the same message whatever the value.
- The model's prompt names only the tables and fields she may read, and `{{userRole}}` is her role.
- A record action runs only where the records API lets her act: her row and field rules apply, and the record names her as author. A call held for approval still runs as her.
- An `auth` action needs a caller with admin rights. A refused action is reported to the model.
- A visitor signed in to nothing, on an agent whose `permissions` admit `all`, reads only tables with `read: all` and live rows her row rules admit, and takes no record or `auth` action.

## Constraints without a caller

- A schedule or automation run uses the agent's `role`, narrowed to `tools`, and `{{userRole}}` is that role.
- Conversations belong to their account and are deleted with it. `GET /api/admin/agents/<name>/conversations` names each person as `userId` and `userName`, never the email, and accepts `?userId=`, a date window and `?q=`.

## Prove it live

As a member, ask the billing chat for the invoice total: it answers. As a person whose role may not read `invoices`, the same question gets an answer that knows no such table.
