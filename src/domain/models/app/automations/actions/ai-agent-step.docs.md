# AI Agent Step

> Hand a task to one of the app's agents from inside a workflow; it plans several steps with its own tools, under its allowlist, role, limits and approval rule.

Use when the person asks: "have the assistant resolve each new ticket", "let the agent handle it and tell me what it did", "run the support agent on every complaint".

## Operation

No operation ships for this yet: edit the config below.

## Config

The agent is declared under `agents` (see **Agents Overview**).

```yaml
auth: { strategies: [{ type: emailAndPassword }], roles: [{ name: support, level: 30 }] }
tables:
  - name: tickets
    fields:
      [
        { id: 1, name: title, type: single-line-text },
        { id: 2, name: tier, type: single-line-text },
      ]
agents:
  - name: support-resolver
    role: support
    systemPrompt: You resolve support tickets from the knowledge base.
    tools: { tables: [tickets], actions: [record.read, record.list] }
automations:
  - name: resolve-ticket
    trigger: { type: record, table: tickets, events: [create] }
    actions:
      - name: resolve
        type: ai
        operator: agent
        props:
          agent: support-resolver
          task: 'Resolve ticket {{trigger.data.record.id}} using the knowledge base.'
          context: { customerTier: '{{trigger.data.record.tier}}' }
          maxSteps: 8 # without it, termination depends on a model
          responseFormat: json
```

## Constraints

- Set `maxSteps`: without it, termination depends on a model.
- Each tool call really runs, inside the same run, after the agent's allowlist, role, limits and approval rule.
- A call that needs approval waits for a person, and the step lists it in `pendingApprovals`.
- With knowledge retrieval on, it reads its own knowledge base and the shared documents, never another agent's.
- In a run started by hand, it grounds only on records and fields the person may read. A run nobody started keeps the agent's declared reach.
- The provider, the failure codes (`invalid_tool`, `table_not_found` among them) and the retries are those of **AI Actions**.

## Prove it live

Add a ticket: the run history shows the `resolve` step with the agent's answer, and any action waiting for a person under `pendingApprovals`.
