# Agent Work Patterns: Plan, Task, Queue, Subagent

> **Feature Area**: AI - Chat - Agent work patterns
> **Status**: `[ ]` Not Started. These stories are planned. Each needs an event the agent runtime does not emit (DEC-641).
> **Reference**: shadcn/ui AI Elements (October 2026): Plan, Task, Queue, Subagent

## Context

The chat window draws what one agent does in one turn: the reply, the model's reasoning, each tool call as a Trace line, and a held call's decision. shadcn's AI Elements add four more patterns, and each of them draws state that this runtime does not produce:

- **Plan**: the steps an agent intends to take, ticked off as it goes.
- **Task**: one unit of work, with its progress and what it touched.
- **Queue**: the turns and tasks waiting their turn.
- **Subagent**: a second agent the first one handed work to, with its own trace.

Each story below starts with the event the runtime must emit. The window draws only what the stream carries, so the anatomy comes second. The order follows DEC-641: Plan, then Task, then Queue, then Subagent, from the cheapest runtime change to the widest.

---

## US-AI-CHAT-AGENT-WORK-PATTERNS-001: The agent shows its plan and ticks it off

**As a** developer,
**I want to** have an agent state the steps it intends to take before a long turn, and mark each one as it completes it,
**so that** the person chatting sees where a multi-step answer is going, and can stop it early when the plan is wrong.

### Runtime first

The agent gets a built-in `update_plan` tool, like `load_skill`. Its arguments are a list of steps, each with a title and a state (`pending`, `in-progress`, `done`). The stream carries the plan as a typed `plan` event, which replaces the previous one. A plan is never parsed from the model's prose.

### Acceptance Criteria

| Spec ID   | Criterion                                                                                                       | Status |
| --------- | --------------------------------------------------------------------------------------------------------------- | ------ |
| _planned_ | An agent that calls `update_plan` streams a `plan` event listing its steps and their states                     | [ ]    |
| _planned_ | The window draws the plan above the answer, one line per step, and ticks a step when a later plan marks it done | [ ]    |
| _planned_ | A plan whose arguments do not decode is refused as a failed tool call, and no plan is drawn                     | [ ]    |
| _planned_ | A stopped turn keeps its last plan, with the step in progress left unticked                                     | [ ]    |

### Implementation References

- **Decision**: DEC-641 in `docs/user-stories/decisions.md`
- **Runtime**: `src/application/use-cases/agents/agent-runtime.ts`

---

## US-AI-CHAT-AGENT-WORK-PATTERNS-002: A long piece of work is a task with its own progress

**As a** developer,
**I want to** have an agent run a long piece of work, such as importing a file or reconciling a month of invoices, as a task with its own progress,
**so that** the person chatting can follow it, and come back to it, without keeping the turn open.

### Runtime first

A task is a record of its own: its title, its state, its progress, and the records it created or changed. A turn can start one and end while it runs. The stream reports `task` events, and the conversation can list a session's tasks again after a reload.

### Acceptance Criteria

| Spec ID   | Criterion                                                                                                   | Status |
| --------- | ----------------------------------------------------------------------------------------------------------- | ------ |
| _planned_ | A turn that starts a task streams a `task` event with its id, title and state, and ends while the task runs | [ ]    |
| _planned_ | The window draws the task with its progress, and moves it to done or failed as its events arrive            | [ ]    |
| _planned_ | A reader who reloads the page finds the session's running task drawn again, from the conversation           | [ ]    |
| _planned_ | A task lists only the records its reader may read, like any tool result                                     | [ ]    |

### Implementation References

- **Decision**: DEC-641 in `docs/user-stories/decisions.md`
- **Runtime**: `src/application/use-cases/agents/agent-runtime.ts`

---

## US-AI-CHAT-AGENT-WORK-PATTERNS-003: Messages and tasks wait their turn in a queue

**As a** developer,
**I want to** have the person chatting send a follow-up while the agent is still answering, and see it wait its turn,
**so that** a question is never lost, and the order the agent will take things in is visible.

### Runtime first

A session keeps an ordered queue of the turns sent while another runs. The stream reports `queue` events when a turn joins, starts or is withdrawn. Withdrawing a queued turn is a request on the session, like Stop.

### Acceptance Criteria

| Spec ID   | Criterion                                                                                                  | Status |
| --------- | ---------------------------------------------------------------------------------------------------------- | ------ |
| _planned_ | A message sent while a turn runs joins the session's queue instead of being refused                        | [ ]    |
| _planned_ | The window draws the queued messages under the composer in order, and each leaves the queue when it starts | [ ]    |
| _planned_ | The reader can withdraw a queued message before it starts, and it is never sent to the model               | [ ]    |

### Implementation References

- **Decision**: DEC-641 in `docs/user-stories/decisions.md`
- **Runtime**: `src/application/use-cases/agents/agent-runtime.ts`

---

## US-AI-CHAT-AGENT-WORK-PATTERNS-004: An agent hands part of the work to another agent

**As a** developer,
**I want to** let an agent hand part of a question to another declared agent, and have the window show that agent's work apart,
**so that** a specialised agent does what it is for, and the person chatting sees who did what.

### Runtime first

One agent can hand work to another. ADR-046 does not cover this yet, and it needs a decision of its own first:

- which agents may call which;
- whose role the second agent runs with, when it is still as the reader;
- how deep a chain may go.

The stream nests the second agent's events under a `subagent` event. Each event carries the name of the agent that emitted it.

### Acceptance Criteria

| Spec ID   | Criterion                                                                                             | Status |
| --------- | ----------------------------------------------------------------------------------------------------- | ------ |
| _planned_ | An agent may hand work only to the agents its configuration names, and a call to any other is refused | [ ]    |
| _planned_ | The second agent's tools run as the reader too, with her full access like the first agent's           | [ ]    |
| _planned_ | The window draws the second agent's work as a nested trace named after it, collapsed once it is done  | [ ]    |
| _planned_ | A chain deeper than the configured limit is refused, and the refusal is drawn as a failed call        | [ ]    |

### Implementation References

- **Decision**: DEC-641 in `docs/user-stories/decisions.md`
- **Related**: `docs/user-stories/as-developer/design-system/component-types/ai/ai-chat.md` (Phase C, Trace anatomy)
