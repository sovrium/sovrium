# AI Agents

> **Feature Area**: AI Agents
> **Schema**: `src/domain/models/app/agents/`
> **API Schema**: `src/domain/models/api/agents/`
> **API Routes**: `GET /api/agents`, `GET /api/agents/:name`, `POST /api/agents/:name/execute`, `GET /api/agents/:name/approvals`, `GET /api/agents/:name/approvals/:id`, `POST /api/agents/:name/approvals/:id/approve`, `POST /api/agents/:name/approvals/:id/reject`, `GET /api/agents/:name/schedule`, `POST /api/agents/:name/schedule/trigger`, `GET /api/agents/:name/usage`
> **Depends on**: Authentication (RBAC roles). AI Configuration (`AI_PROVIDER`) is _optional at boot_ — without a resolvable provider, agents boot **inert** (DEC-057) rather than blocking startup.

---

## Overview

Sovrium AI agents are autonomous or semi-autonomous actors defined in app configuration. Each agent operates within the existing RBAC system: in a chat it acts with the full access of the person chatting; with nobody asking (an automation, a schedule) it acts as a synthetic user with its declared role. Either way it appears in activity logs and is subject to the same access controls as human users (DEC-1741).

### Agent-as-User Model

Agents are stored in `auth.user` with `type='agent'` and a synthetic email (`{agent-name}@agents.sovrium.local`). This means:

- **No new permission system**: Agents inherit role-based permissions identically to human users
- **Full audit trail**: Agent actions appear in activity monitoring with clear attribution
- **Familiar model**: Admins manage agent access using the same role concepts they already know
- **Session isolation**: Each agent execution gets its own session context

### Double-Gate Security

With nobody asking (an automation's `ai/agent` step, a schedule), every agent action passes through TWO security gates. In a chat, the data tools pass the person's own permissions instead, and only `tools.actions` still gates the agent's non-data actions:

```
Agent wants to perform action
    │
    ▼
Gate 1: RBAC Permission Check
    │   Does the agent's role allow this action on this table?
    │   (Same check as human users)
    │
    ▼
Gate 2: Tool Allowlist Check
    │   Is this table/action explicitly listed in the agent's
    │   capabilities config?
    │
    ▼
Action Executed (or Rejected)
```

An agent with `role: admin` but `capabilities.tables: [tickets]`, run by an automation, can ONLY access the `tickets` table, even though the admin role grants broader permissions. The allowlist is always the stricter constraint for an unattended run. In a chat neither applies: the agent reaches what the person chatting reaches.

### Minimal Configuration Example

```yaml
agents:
  - name: support-agent
    role: member
    systemPrompt: 'You are a customer support agent for our platform.'
    tools:
      tables: [tickets, customers]
      actions: [record.read, record.update]
```

## Sub-Stories

| Story                      | File                                                   | Description                                                     |
| -------------------------- | ------------------------------------------------------ | --------------------------------------------------------------- |
| Agent Definitions          | [definition.md](definition.md)                         | Name, role, model, system prompt, enabled                       |
| Agent Tool Scoping         | [tools.md](tools.md)                                   | Table and action allowlists                                     |
| Human-in-the-Loop Approval | [approval.md](approval.md)                             | Approval workflows for sensitive actions                        |
| Agent Scheduling           | [schedule.md](schedule.md)                             | Cron-based periodic task execution                              |
| RBAC Integration           | [permissions.md](permissions.md)                       | Role inheritance, auth.user storage, audit                      |
| Operational Limits         | [limits.md](limits.md)                                 | Rate limits, token budgets, concurrency caps                    |
| Inert Without a Provider   | [inert-without-provider.md](inert-without-provider.md) | Boot inert + graceful degradation when no AI provider (DEC-057) |
| The Built-in System Agent  | [system-agent.md](system-agent.md)                     | Read-only assistant every app carries once a provider is set    |
| One Agent Runtime          | [runtime.md](runtime.md)                               | One loop for chat, automations and schedules                    |
| Agent Skills               | [skills.md](skills.md)                                 | SKILL.md know-how loaded on demand                              |

## US-AI-AGENTS-CROSS-CUTTING: Cross-Cutting Agent Requirements

**As a** developer,
**I want to** ensure all agents share common validation, security, and monitoring behaviors,
**so that** I can rely on consistent guarantees across all agent types.

### Acceptance Criteria

These apply across ALL agent sub-stories:

| Spec ID                | Criterion                                                                                                                              | Status |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-AGENT-CROSS-001 | Agents require `auth` configuration in the app schema (RBAC). An `AI_PROVIDER` is NOT required to boot: without one, agents boot inert | ✅     |
| APP-AI-AGENT-CROSS-002 | Agent names must be unique within the schema and follow kebab-case format (`/^[a-z0-9]+(-[a-z0-9]+)*$/`)                               | ✅     |
| APP-AI-AGENT-CROSS-003 | Agent actions appear in activity monitoring with `actor.type = 'agent'` and `actor.name = '{agent-name}'`                              | ✅     |
| APP-AI-AGENT-CROSS-004 | Agents with `enabled: false` cannot execute (scheduled tasks skipped, API calls rejected)                                              | ✅     |
| APP-AI-AGENT-CROSS-005 | Agent actions respect the same rate limits as human users with the same role                                                           | ✅     |

> **Inert agents (DEC-057)**: when an app declares `agents:` but no AI provider can be
> resolved at startup (`AI_PROVIDER` unset/empty), `sovrium start` boots with the agents
> **inert** rather than crashing — see the dedicated sub-story
> [inert-without-provider.md](inert-without-provider.md) (`APP-AI-AGENT-INERT-001..006`).

### Implementation References

- **Schema**: `src/domain/models/app/agents/index.ts`
- **E2E Spec**: `specs/ai/agents/cross-cutting.spec.ts`

---

## Regression Tests

| Spec ID                          | Description                            | File                                        |
| -------------------------------- | -------------------------------------- | ------------------------------------------- |
| APP-AI-AGENT-DEF-REGRESSION      | Full agent definition lifecycle        | `specs/ai/agents/agent-definition.spec.ts`  |
| APP-AI-AGENT-TOOLS-REGRESSION    | Tool scoping and double-gate security  | `specs/ai/agents/agent-tools.spec.ts`       |
| APP-AI-AGENT-APPROVAL-REGRESSION | Human-in-the-loop approval workflow    | `specs/ai/agents/agent-approval.spec.ts`    |
| APP-AI-AGENT-SCHEDULE-REGRESSION | Scheduled agent task execution         | `specs/ai/agents/agent-schedule.spec.ts`    |
| APP-AI-AGENT-PERMS-REGRESSION    | RBAC integration and auth.user storage | `specs/ai/agents/agent-permissions.spec.ts` |
| APP-AI-AGENT-LIMITS-REGRESSION   | Operational limits enforcement         | `specs/ai/agents/agent-limits.spec.ts`      |
