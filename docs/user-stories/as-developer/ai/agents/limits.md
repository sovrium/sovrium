# Operational Limits

> **Feature Area**: AI Agents - Operational Limits
> **Schema**: `src/domain/models/app/agents/limits.ts`

## US-AI-AGENTS-LIMITS: Configure Agent Operational Limits

**As a** developer,
**I want to** set rate limits, token budgets, and concurrency caps for each agent,
**so that** runaway agents cannot exhaust API quotas or overwhelm the system.

### Configuration

```yaml
agents:
  - name: support-agent
    role: member
    systemPrompt: 'You are a customer support agent.'
    tools:
      tables: [tickets, customers]
      actions: [record.read, record.update]
    limits:
      maxActionsPerMinute: 10 # max DB/email actions per minute
      maxTokensPerDay: 100000 # max LLM tokens consumed per day
      maxConcurrentTasks: 3 # max simultaneous executions
      perMember: # each signed-in member's own allowance with this agent
        tokens: 50000
        period: month # or day; month by default
        roles: { admin: 200000 } # a role's own allowance

  - name: bulk-processor
    role: admin
    systemPrompt: 'You process large batches of records.'
    tools:
      tables: [imports, products]
      actions: [record.read, record.create, record.update]
    limits:
      maxActionsPerMinute: 50 # higher limit for batch work
      maxTokensPerDay: 500000 # higher token budget
      maxConcurrentTasks: 1 # single execution only (sequential)

  - name: chat-assistant
    role: viewer
    systemPrompt: 'You answer questions about app data.'
    tools:
      tables: [orders, customers]
      actions: [record.read]
    # no limits section = system defaults applied
```

### Limits Schema

| Field                 | Type   | Required | Default  | Description                                                                          |
| --------------------- | ------ | -------- | -------- | ------------------------------------------------------------------------------------ |
| `maxActionsPerMinute` | number | No       | `30`     | Maximum DB/email actions per minute                                                  |
| `maxTokensPerDay`     | number | No       | `200000` | Maximum LLM tokens consumed per 24h                                                  |
| `maxConcurrentTasks`  | number | No       | `5`      | Maximum simultaneous task executions                                                 |
| `perMember`           | object | No       | none     | Each signed-in member's token allowance per day or month, with an allowance per role |

### An allowance for each member (DEC-1519)

`perMember` gives each signed-in member her own token allowance with the agent:

- **Counted per member** over the current UTC day or calendar month, from the tokens the provider reports for each turn she starts (input plus output); a provider that reports none is counted at one token per four characters sent and received, and a turn she stops, or whose connection drops, at one token per four characters of her message and of what was streamed before the stop. Starting the agent by hand through its schedule trigger or its execute route is a turn she started; only an automation's agent step and the schedule's own runs count toward the agent alone (DEC-1519 A1).
- **Refused past it**: a turn starts only while her spending is under her allowance, and the one that takes her past it still finishes; turns she starts at the same moment may each take her past it by their own cost. The next is answered `429` with the code `MEMBER_AI_LIMIT`, the agent's name and when the allowance resets, before the provider is called. Other members are not affected.
- **Per role**: `roles` gives the members holding a role their own allowance in place of `tokens`.
- **Kept across restarts**, and erased with the account.
- **Read by the member herself**: `GET /api/agents/{name}/usage/me` answers what she spent, her allowance and when it resets; `404` for an agent without `perMember`.
- **Refused at load**: `perMember` in an app without `auth`, and a role the app does not have.

### Acceptance Criteria

| Spec ID                 | Criterion                                                                                                                                                                                                      | Status |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-AGENT-LIMITS-001 | Agent exceeding `maxActionsPerMinute` has subsequent actions queued (not dropped)                                                                                                                              | ✅     |
| APP-AI-AGENT-LIMITS-002 | An agent whose daily budget cannot hold one call's estimate is refused with "Daily token budget exhausted for agent '{name}'" before the model is called, its first call of the day included                   | ✅     |
| APP-AI-AGENT-LIMITS-003 | Agent at `maxConcurrentTasks` has new task requests queued until a slot opens                                                                                                                                  | ✅     |
| APP-AI-AGENT-LIMITS-004 | `maxActionsPerMinute` must be a positive integer                                                                                                                                                               | ✅     |
| APP-AI-AGENT-LIMITS-005 | `maxTokensPerDay` must be a positive integer                                                                                                                                                                   | ✅     |
| APP-AI-AGENT-LIMITS-006 | `maxConcurrentTasks` must be a positive integer                                                                                                                                                                | ✅     |
| APP-AI-AGENT-LIMITS-007 | Default limits are applied when `limits` section is omitted (30 actions/min, 200k tokens/day, 5 concurrent)                                                                                                    | ✅     |
| APP-AI-AGENT-LIMITS-008 | Token usage is tracked per agent per day and resets at midnight UTC                                                                                                                                            | ✅     |
| APP-AI-AGENT-LIMITS-009 | A member whose spending with an agent this month has reached her allowance is answered 429 naming the agent and when it resets, the model is not called, and another member is still answered                  | ✅     |
| APP-AI-AGENT-LIMITS-010 | A role allowance replaces the default for the members holding the role, so an admin keeps asking after a member is refused                                                                                     | ✅     |
| APP-AI-AGENT-LIMITS-011 | A member reads her own allowance on an agent, what she has spent this month and when it resets, and an agent without an allowance per member answers 404                                                       | ✅     |
| APP-AI-AGENT-LIMITS-012 | A daily allowance covers the current UTC day and resets at the next midnight UTC                                                                                                                               | ✅     |
| APP-AI-AGENT-LIMITS-013 | What a member has spent is kept across a restart, so she is still refused after the server starts again                                                                                                        | ✅     |
| APP-AI-AGENT-LIMITS-014 | A turn whose provider reports no usage counts one token per four characters sent and received, so a long answer spends the allowance                                                                           | ✅     |
| APP-AI-AGENT-LIMITS-015 | Validate refuses an allowance per member in an app without sign-in, and a role allowance naming a role the app does not have, each naming the agent                                                            | ✅     |
| APP-AI-AGENT-LIMITS-016 | Erasing an account deletes what it spent with every agent                                                                                                                                                      | ✅     |
| APP-AI-AGENT-LIMITS-017 | A turn the member stops while it streams is still counted, at one token per four characters of her question and of what was streamed before the stop                                                           | ✅     |
| APP-AI-AGENT-LIMITS-018 | A member starting the agent by hand through its schedule trigger or its execute route spends her own allowance, and once it is spent both are answered 429 with the member limit before the model is called    | ✅     |
| APP-AI-AGENT-LIMITS-019 | A reply stopped while it streams counts toward the agent's daily token budget, at one token per four characters of the question and of what was streamed before the stop                                       | ✅     |
| APP-AI-AGENT-LIMITS-020 | What an agent has spent today toward its daily token budget is kept across a restart, so the server starting again on the same database reads the same figure                                                  | ✅     |
| APP-AI-AGENT-LIMITS-021 | What another server process on the same database spent today counts toward the agent's daily token budget, so the agent is refused once the stored day leaves less than one call                               | ✅     |
| APP-AI-AGENT-LIMITS-022 | Two turns of one agent that end at the same time are both counted in the stored day, so neither turn's tokens are lost                                                                                         | ✅     |
| APP-AI-AGENT-LIMITS-023 | Turns of one agent asked at the same moment are admitted only while the stored day can hold each one's estimate, so the agent's day never ends above its budget when each call costs no more than its estimate | ✅     |
| APP-AI-AGENT-LIMITS-024 | A streamed reply whose provider reports no usage counts toward the agent's day at one token per four characters sent and received                                                                              | ✅     |
| APP-AI-AGENT-LIMITS-025 | A chat turn is refused with the budget sentence before the model is called once the agent's stored day cannot hold the call                                                                                    | ✅     |
| APP-AI-AGENT-LIMITS-026 | An automation's agent step whose agent has spent its day fails with the budget sentence, is not retried, and the model is not called                                                                           | ✅     |
| APP-AI-AGENT-LIMITS-027 | Starting an agent's schedule by hand is refused with the budget sentence before the model is called once its stored day is spent                                                                               | ✅     |
| APP-AI-AGENT-LIMITS-028 | The budget refusal carries the code AGENT_DAILY_BUDGET and a Retry-After header counting the seconds to the next midnight UTC                                                                                  | ✅     |
| APP-AI-AGENT-LIMITS-029 | A disabled agent does not answer in the chat: the turn is answered 403 with the disabled sentence and the model is not called                                                                                  | ✅     |
| APP-AI-AGENT-LIMITS-030 | An agent that declares no maxTokens reserves the answer length the provider is sent by default, 4,096 tokens, so a daily budget of 3,000 refuses its first call before the model is asked                      | ✅     |
| APP-AI-AGENT-LIMITS-031 | An agent that declares no maxTokens reserves the instance AI_MAX_TOKENS as its answer length, so with AI_MAX_TOKENS at 500 a daily budget of 1,000 admits a short question                                     | ✅     |
| APP-AI-AGENT-LIMITS-032 | What one server process spends of an agent's daily budget, a second process on the same database refuses with the budget sentence once the stored day cannot hold a call, before the model is called           | ✅     |
| APP-AI-AGENT-LIMITS-033 | Turns of one agent sent to two server processes on the same database at the same time are both counted in the agent's stored day                                                                               | ✅     |

### A stopped reply and the daily budget (DEC-1519 A2)

The agent-wide `maxTokensPerDay` counts a reply that ended early (stopped, connection dropped, stream cut by the provider) exactly as the allowance per member does: the usage the provider reported, when it arrived before the end; otherwise one token per four characters of the question and of the text streamed, rounded up. A provider that failed before streaming anything adds nothing.

### The daily budget kept across restarts (DEC-1521)

`maxTokensPerDay` is counted in the database, as the allowance per member is: a restart, a reload under `--watch`, or a second server process on the same database reads the day's count as it stands, so the budget bounds a day's spending whatever happens to the process.

The store, as DEC-1521 Amendment A1 settles it: one row per agent and UTC day in `system.ai_agent_daily_usage` on both engines, added to in one statement after each turn, so two processes on one database and two turns ending together each count in full (`-021`, `-022`). The rows name an agent, never a person. `-021` writes the other process's day itself; `-032` and `-033` run two real server processes on one database: what one spends, the other refuses once the day cannot hold a call, and turns sent to both at the same time are both counted.

### Reserved before each call, on every road (DEC-1521 A2 and A3)

`maxTokensPerDay` bounds what the agent may **start**. Before every model call, each step of a turn included, the call's estimate is added to the stored day in one statement that adds it only while the day stays within the budget; a call that does not fit is refused before the model is asked, the first call of the day included. The estimate is one token per four characters of everything the call sends (its messages, the definitions of the tools it offers, what it may quote of each attached file), 1,600 tokens per image, plus the longest answer the call allows: the agent's `maxTokens`, otherwise `AI_MAX_TOKENS`, otherwise 4,096 (DEC-1521 A4). When the call ends, its cost (the provider's count, or one token per four characters sent and received) replaces its estimate. The day can end above the budget only by what calls already running cost beyond their estimate.

Every road that runs an agent goes through the same gate: the chat, a regenerated or edited message, the execute route, the schedule's manual trigger and its cron, a run resumed by an approval or an answer, an automation's agent step, the summary and drafts buttons, and the embedded widget. Refused, a road with a caller answers `429` with `{ error: "Daily token budget exhausted for agent '<name>'.", code: "AGENT_DAILY_BUDGET" }` and `Retry-After` until the next midnight UTC; a cron firing is skipped with a warning in the log; an automation step fails with `agent_daily_budget_exhausted: …` and is not retried. A day that cannot be read refuses the call with `503`. A disabled agent is refused by the same gate (the chat answers `403`).

Unit contracts, which an end-to-end run cannot show reliably:

- the reservation statement, on PostgreSQL and on SQLite, admits exactly 12 of 20 concurrent reservations of 1,000 tokens against a budget of 12,000 and stores 12,000 (two processes reserving at the same instant stay here: the process-group harness boots processes one after the other and cannot line two reservations up to the instant; `-033` proves that two processes' overlapping turns both count);
- each call is settled once, on whichever path ends it (answered, stopped, cut off, provider failure), and a provider that failed before streaming gives its estimate back;
- a settlement that cannot be written leaves the reservation counted;
- the cron runner, the approval and elicitation resume and the message regenerate each call the gate before the model (a guard that refuses, no model call).

### The estimate counts what the call may cost (DEC-1521 A4)

An agent that declares no `maxTokens` may be answered at the length its provider is sent: the instance's `AI_MAX_TOKENS`, otherwise 4,096 tokens. The estimate reserves that length, so a budget too small to hold one such answer refuses the call before the model is asked (`-030`), and an instance bounding answers lower admits a smaller budget (`-031`). The tool definitions a call offers, what may be quoted of an attached file and each image count toward what it sends. A tool that asks a model, the browser of a chat agent, has each of its model calls reserved and charged to the agent, and to the member whose turn called it (`APP-AUTOMATION-ACTION-BROWSER-AGENT-022`, `-023`).

Unit contracts (`agent-turn-charges.test.ts`): an image counts 1,600 tokens; a file counts the characters that may be quoted of it (20,000 by default); the tool definitions raise the estimate by one token per four characters of their serialised form.

Searching an agent's knowledge embeds the question; that embedding is not counted toward `maxTokensPerDay`.

### Implementation References

- **Schema**: `src/domain/models/app/agents/limits.ts`
- **Wire contract**: `src/domain/models/api/agents/agents.ts` (`agentMemberUsageResponseSchema`)
- **E2E Spec**: `specs/ai/agents/limits.spec.ts`
- **Decision**: DEC-1519 (the allowance for each member), DEC-1521 (the daily budget stored; A2 reserved before each call; A3 one gate for every road)
