# One Agent Runtime

> **Feature Area**: AI - Agents - Runtime

## US-AI-AGENTS-RUNTIME: One Agent Runtime for Chat, Automations and Schedules

**As a** developer,
**I want to** have an agent behave the same whether a person chats with it, an automation runs it or its schedule fires,
**so that** what I declare for the agent — its tools, its approvals, its limits — holds on every surface, and a tool that works in one place cannot be a no-op in another.

### How It Works

An agent can be reached four ways: the agent-bound chat (`POST /api/ai/chat` with `agent`), the per-agent chat (`POST /api/agents/{name}/chat`), an automation's `ai:agent` step, and its `schedule`.

All four run one loop. Given the agent, the conversation so far and the caller (a person, or the automation or schedule acting under the agent's role), the loop asks the model, runs each tool call through the same gates — the caller's permissions, the tool allowlist, the approval rule, the limits — feeds every result back, and stops on a final answer, on `maxSteps`, or on a pause (an approval, a question to the user). Every step is written to the agent activity log with the surface that started it.

**Whose permissions** (DEC-1741). In a chat the caller is the person, with her full access: the data tools reach every table she may, and `role` and `tools.tables` are not read. With nobody asking, the caller is the agent's declared `role`, limited to `tools.tables` and its `record.*` actions. The rate limit and the approver level stay on the agent's `role` in both cases.

A surface only decides how the turn is delivered: a JSON reply, a stream of events, or a step output.

### Approval is per tool call, everywhere

An agent's `approval` rule applies to the **tool call** it covers, on every surface. When the model asks for a covered action, that one call is held as a pending approval named after the action (`record.create`), the turn pauses, and the call runs only once a human approves it — in a chat turn, in an automation's `ai:agent` step, and in a scheduled run alike. Calls the rule does not cover run at once.

A scheduled run starts at once: only its covered tool calls wait, never the run as a whole.

### Acceptance Criteria

| Spec ID                  | Criterion                                                                                                                                       | Status |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-AGENT-RUNTIME-001 | The same agent creates the same record from a chat turn, an automation step and its schedule, and the model of each run receives the new record | ✅     |
| APP-AI-AGENT-RUNTIME-002 | Every tool step of an agent turn is written to the activity log with the name of the agent, the tool, and the surface that started the turn     | ✅     |
| APP-AI-AGENT-RUNTIME-003 | An action covered by the approval rule of the agent pauses the turn on every surface, including a scheduled run, and runs only once approved    | ✅     |

### E2E Spec File

- `specs/ai/agents/runtime.spec.ts`

### Implementation References

- **Automation agent step**: `src/application/use-cases/automations/action-handlers/ai-agent.ts`
- **Agent-bound chat tool loop**: `src/presentation/api/agents/chat-tool-calling.ts`
- **Per-agent chat**: `src/presentation/api/agents/mcp-status-routes.ts`
- **Schedule runner**: `src/presentation/api/agents/agent-schedule-runner.ts`
- **Gates**: `src/presentation/api/agents/agent-execution-gates.ts`, `src/presentation/api/agents/approval-decision.ts`
