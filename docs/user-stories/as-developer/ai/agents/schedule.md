# Agent Scheduling

> **Feature Area**: AI Agents - Scheduling
> **Schema**: `src/domain/models/app/agents/schedule.ts`

## US-AI-AGENTS-SCHEDULE: Schedule Periodic Agent Tasks

**As a** developer,
**I want to** schedule agents to run periodically via cron expressions,
**so that** agents can perform recurring tasks like triage, cleanup, and reporting without manual triggering.

### Configuration

```yaml
agents:
  - name: ticket-triage
    role: member
    systemPrompt: 'You triage incoming support tickets.'
    tools:
      tables: [tickets]
      actions: [record.read, record.update]
    schedule:
      cron: '*/15 * * * *' # every 15 minutes
      timezone: 'Europe/Paris'
      taskPrompt: 'Check for new unassigned tickets and triage them by priority based on subject and description.'

  - name: weekly-report
    role: viewer
    systemPrompt: 'You generate weekly summary reports.'
    tools:
      tables: [orders, customers]
      actions: [record.read]
    schedule:
      cron: '0 9 * * MON' # every Monday at 9:00 AM
      timezone: 'America/New_York'
      taskPrompt: "Generate a summary of last week's orders: total count, revenue, top 5 customers."

  - name: data-cleanup
    role: admin
    systemPrompt: 'You archive records past their retention period.'
    tools:
      tables: [audit_log, archived_records]
      actions: [record.read, record.update, record.delete]
    approval:
      mode: all
      timeout: 7200
    schedule:
      cron: '0 2 * * *' # daily at 2:00 AM
      timezone: 'UTC'
      taskPrompt: 'Find audit_log records older than 90 days and archive them.'
```

### Schedule Schema

| Field        | Type   | Required | Default | Description                           |
| ------------ | ------ | -------- | ------- | ------------------------------------- |
| `cron`       | string | Yes      | --      | Standard cron expression (5-field)    |
| `timezone`   | string | No       | `UTC`   | IANA timezone identifier              |
| `taskPrompt` | string | Yes      | --      | Prompt describing the task to execute |

### What Fires a Scheduled Agent

The server arms each agent's `schedule.cron` when it starts and runs the agent **in-process**, never over HTTP. `GET /api/agents/:name/schedule` answers the schedule with its `nextRunAt`. Three properties follow:

- A cron fire is **not an external caller**, so `permissions.trigger` does not
  apply to it. An agent restricted to `trigger: ['admin']` still runs on its cron
  (APP-AI-AGENT-SCHEDULE-015).
- A cron-fired run is attributed to the agent on the AI-monitoring feed, with the
  same `actor_type='agent'` / `action='agent.scheduled'` shape the manual trigger
  writes (APP-AI-AGENT-SCHEDULE-013).
- The schedule is disposed on restart, so a reload leaks no timer
  (APP-AI-AGENT-SCHEDULE-016), as on the automation scheduler
  (`APP-AUTOMATION-TRIGGER-SCHEDULE-013`).

### The Manual Trigger Keeps the Gates of `/execute`

`POST /api/agents/:name/schedule/trigger` runs the agent's scheduled task once, on
demand, through the same gates as `POST /api/agents/:name/execute`: the provider
check, the action rate limit, the agent's own `limits` and its daily token budget
(APP-AI-AGENT-SCHEDULE-009 to -012).

### Approval Is Per Tool Call

A scheduled run is not approved as a whole. It starts at once, like a chat turn
or an automation step, and only a tool call the agent's `approval` rule covers
waits for a human, as a pending approval named after the action it would take
(`record.update`, for example). The manual trigger then answers `202` with
`status: 'pending_approval'`; a run whose model answers in prose and calls no
tool simply completes. The same rule holds on every surface (see the agent
runtime story).

### Acceptance Criteria

| Spec ID                   | Criterion                                                                                                                                                           | Status |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-AGENT-SCHEDULE-001 | An agent with `schedule.cron` is fired by the live scheduler, with no HTTP request                                                                                  | ✅     |
| APP-AI-AGENT-SCHEDULE-002 | `schedule.cron` must be a valid 5-field cron expression                                                                                                             | ✅     |
| APP-AI-AGENT-SCHEDULE-003 | Invalid cron expression causes schema validation error                                                                                                              | ✅     |
| APP-AI-AGENT-SCHEDULE-004 | `schedule.timezone` must be a valid IANA timezone identifier                                                                                                        | ✅     |
| APP-AI-AGENT-SCHEDULE-005 | `schedule.timezone` defaults to `UTC` when not specified                                                                                                            | ✅     |
| APP-AI-AGENT-SCHEDULE-006 | `schedule.taskPrompt` is sent to the LLM as the user message for each scheduled execution                                                                           | ✅     |
| APP-AI-AGENT-SCHEDULE-007 | Disabled agents (`enabled: false`) skip scheduled executions                                                                                                        | ✅     |
| APP-AI-AGENT-SCHEDULE-008 | A scheduled run pauses on the tool call its approval rule covers, and writes nothing until approved                                                                 | ✅     |
| APP-AI-AGENT-SCHEDULE-009 | The manual trigger degrades to 503 when no AI provider is configured, like `/execute`                                                                               | ✅     |
| APP-AI-AGENT-SCHEDULE-010 | The manual trigger is subject to the per-agent action rate limit                                                                                                    | ✅     |
| APP-AI-AGENT-SCHEDULE-011 | The manual trigger honours the agent's `limits.maxActionsPerMinute` budget                                                                                          | ✅     |
| APP-AI-AGENT-SCHEDULE-012 | A scheduled run is charged to the agent's daily token budget                                                                                                        | ✅     |
| APP-AI-AGENT-SCHEDULE-013 | A cron-fired run appears in activity monitoring as the agent                                                                                                        | ✅     |
| APP-AI-AGENT-SCHEDULE-014 | The scheduler never fires a disabled agent                                                                                                                          | ✅     |
| APP-AI-AGENT-SCHEDULE-015 | The scheduler runs in-process under the agent identity, not as an external caller                                                                                   | ✅     |
| APP-AI-AGENT-SCHEDULE-016 | Agent schedules are torn down on restart, leaving no zombie timer                                                                                                   | ✅     |
| APP-AI-AGENT-SCHEDULE-017 | A person whose role is below the agent's role cannot start its scheduled run by hand: a viewer is answered as for an agent the app never declared, and nothing runs | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/agents/schedule.ts`
