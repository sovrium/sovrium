# Agent Scheduling & Limits

> When an agent wakes on its own, how to run its task by hand, and how to size a schedule before it costs too much.

Use when the person asks: "every Monday at 9, have the assistant summarise last week's tickets", "run the agent every morning", "run the weekly digest now", "the scheduled agent did not run".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - { id: 1, name: tickets, fields: [{ id: 1, name: subject, type: single-line-text }] }
agents:
  - name: digest-agent
    role: member
    systemPrompt: You write short, factual digests.
    tools: { tables: [tickets], actions: [record.list] }
    schedule:
      cron: '0 9 * * MON'
      timezone: Europe/Paris # default: SOVRIUM_TIMEZONE, else UTC
      taskPrompt: Summarize last week's new tickets and post the digest.
```

<!-- sovrium:options AgentScheduleSchema -->

`taskPrompt` says what this run is for. Give it a clear end state ("post the digest"), not an open remit like "check the tickets".

## Constraints

- Set `timezone` whenever the time means something to a person. A named zone follows daylight saving; 9:00 UTC lands at 10:00 or 11:00 in Paris depending on the season.
- A malformed `cron` or unknown `timezone` fails `sovrium validate`.
- The trigger grant does not apply: a timer is not a caller.
- The run is skipped when the agent is `enabled: false`, when no provider is configured, when `maxConcurrentTasks` has no free slot, or when the day's token budget cannot hold the next call (**Agent Limits**).
- `maxActionsPerMinute` and approval apply to each action the run takes.

## Constraints on a run by hand

`POST /api/agents/{name}/schedule/trigger` runs the task prompt now. It is a caller, so it passes the same checks as the execute route:

- `404`: the caller is outside the trigger grant, or her role is below the agent's `role`.
- `503`: no AI provider is configured.
- `202` with a queued status: a rate or concurrency cap is full.
- `429` with a retry header: the action rate limit tripped, or the day's tokens cannot hold the next call.

## Sizing a scheduled agent

Work back from the cron. A daily run reading a hundred records might use 20,000 tokens and thirty actions, so a 100,000-token budget covers a bad day but not a runaway. Every fifteen minutes is 96 runs a day: reconsider the schedule before the budget.

## Prove it live

`POST /api/agents/digest-agent/schedule/trigger` as an admin answers, and the agent's run lists its `record.list` call. `GET /api/agents/digest-agent/usage` shows the tokens it spent.
