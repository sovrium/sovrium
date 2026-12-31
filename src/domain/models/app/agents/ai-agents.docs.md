# Agents Overview

> An autonomous actor that operates as a virtual user: bound to a role, working from an explicit allowlist, and auditable like a person.

Use when the person asks: "an assistant that writes me a sales summary every morning", "a support bot that answers tickets", "an AI helper that only reads orders", "turn off the assistant for now".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }], roles: [{ name: analyst, level: 30 }] }
tables:
  - { id: 1, name: orders, fields: [{ id: 1, name: total, type: currency, currency: EUR }] }
  - { id: 2, name: customers, fields: [{ id: 1, name: email, type: email }] }
agents:
  - name: data-analyst
    role: analyst # its own role; reusing member hands it every right members get later
    systemPrompt: You are an expert data analyst. Be precise and cite the records you used.
    instructions: # one rule each, followed more reliably than a paragraph
      - Never expose customer personal data in summaries.
      - Prefer aggregates over row-level dumps.
    temperature: 0.2 # this agent only; the model is always AI_MODEL
    tools: { tables: [orders, customers], actions: [record.read, record.list] }
    limits: { maxActionsPerMinute: 20, maxTokensPerDay: 100000 }
    schedule: { cron: '0 7 * * *', timezone: UTC, taskPrompt: Produce the daily orders summary. }
```

This agent reads two tables, writes nothing and wakes once a day. It needs authentication and an AI provider.

<!-- sovrium:options AgentDefinitionSchema -->

## The blocks that compose onto it

- `tools`: the tables and actions allowlist (**Agent Tools**).
- `permissions`, `approval`: who may invoke it, which actions wait for a human (**Agent Permissions & Approval**).
- `schedule`, `limits`: when it wakes, its action, token and concurrency caps (**Agent Scheduling & Limits**).
- `memory`, `knowledge`: history and learned facts; the tables and documents it retrieves from (**AI Memory**, **AI RAG**).
- `skills`: skill directories it may use (**Agent Skills**).
- `mcp`: external tools it may invoke, such as a web search on an MCP server (its options below).
- `embed`: a widget on another website (**Agent on Another Website**).

## Constraints

- Sovrium stores each agent as a user of type `agent`. Its actions appear in the activity log under its name. Run by a schedule or an automation, it has exactly its role's table and field permissions; in a chat, those of the person talking to it (**Agent Reach per Caller**).
- No sign-in endpoint accepts an agent: no password, magic link or code. Agent users are left out of the user list unless asked for.
- The user row is created on first start, updated when the role changes and soft-deleted when the agent leaves the config.
- `name` must be kebab-case; `system` is reserved for the built-in agent. `role` must be a declared role.
- An agent naming `model` is refused at load. Every agent uses the operator's `AI_MODEL`.
- `enabled: false` skips scheduled runs. The chat and the execute route answer `403` with `Agent '<name>' is disabled and cannot execute actions.`, and an automation's agent step fails with `agent_disabled`.

## The built-in System Agent

Every app with an AI provider has an agent named `system`, declared nowhere. It knows the app's name, description and tables. It only reads, as the signed-in person, and never changes records or config. Reach it at `POST /api/agents/system/chat`, or with an `ai-chat` whose `agent` is `system`; the operator console's Welcome page uses it. To give an assistant write access, declare your own agent.

## Prove it live

`sovrium validate` passes. Ask `POST /api/agents/data-analyst/chat` for yesterday's total as an admin: the answer cites orders, and the activity log lists the reads under `data-analyst`.
