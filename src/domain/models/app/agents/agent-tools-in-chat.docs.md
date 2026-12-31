# Agent Tools in a Chat

> Which actions an agent takes when a person is chatting with it: her tables, its action list, and the calls that always wait.

Use when the person asks: "the assistant changed a record I didn't list in its tables", "keep the chat assistant from emailing customers on its own", "can a member use the agent to update invoices?".

## Operation

`set_access` narrows what the chat agent reaches, since it acts as the person:

```bash
sovrium op set_access --json '{"entity": "Invoices", "can": "change", "who": "roles", "roles": ["admin"]}'
```

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - { id: 1, name: invoices, fields: [{ id: 1, name: amount, type: currency, currency: EUR }] }
agents:
  - name: billing-agent
    role: member # sets its rate limit and the level an approval escalates from
    systemPrompt: You help with invoices.
    tools: { tables: [invoices], actions: [record.list, email.send] }
pages:
  - { name: billing, path: /billing, components: [{ type: ai-chat, agent: billing-agent }] }
```

## Constraints

- An agent answering a person acts as her. Its data tools reach every table she may use, whatever `role` and `tools.tables` say. `tools.actions` still decides its other actions.
- Every agent offers the record actions on her tables, listed or not. A command such as "Update invoices #12 amount to 30" writes as the chat without an agent would.
- To keep an agent's chats narrow, narrow the role of the people who use it.
- A visitor who is not signed in gets no record or `auth` action.
- A `select` naming a field she may not read is narrowed to the fields she may read.
- A file action reaches only the files the buckets API would serve her. Another person's chat upload is never reachable.
- `email.send`, `http.request`, `file.upload` and `file.delete` always wait for approval, whatever `approval` says. She may reject them, but only someone with admin rights may approve.
- `record.create`, `record.update` and `record.delete` ask her to confirm, unless the agent sets `approval: { mode: none }`.
- `record.update` and `record.delete` find rows as her `record.list` would. A filter on a field she may not read is refused, and hidden records are neither changed nor counted.
- An agent's email always goes from the server's sender, under the app's name. The model cannot set `from` or `bcc`.
- A run from an automation or the agent's schedule follows its `approval` alone, with the app's authority (**Agent Permissions & Approval**).

## Prove it live

As a member, ask the billing chat to email a customer: the call waits with `pending-approval`, and approving it as that member answers `403`.
