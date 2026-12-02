# Agent Scheduling & Limits

> When an agent wakes on its own, and how much it may consume once nobody is watching.

`schedule` wakes an agent on a cron. `limits` caps what it may spend.

```yaml
schedule:
  cron: '0 9 * * MON'
  timezone: Europe/Paris # default: SOVRIUM_TIMEZONE, else UTC
  taskPrompt: Summarize last week's new tickets and post the digest.
```

## The schedule

<!-- sovrium:options AgentScheduleSchema -->

`taskPrompt` says what this run is for. Give it a clear end state ("post the digest"), not an open remit like "check the tickets".

Set `timezone` whenever the time means something to a person. A named zone follows daylight saving; 9:00 UTC lands at 10:00 or 11:00 in Paris depending on the season.

:::details What a scheduled run skips or counts

- A malformed `cron` or unknown `timezone` fails `sovrium validate`.
- The trigger grant does not apply: a timer is not a caller.
- The run is skipped when the agent is `enabled: false`, when no provider is configured, when `maxConcurrentTasks` has no free slot, or when the day's token budget cannot hold the next call.
- `maxActionsPerMinute` and approval apply to each action the run takes.

:::

## Running the task by hand

`POST /api/agents/{name}/schedule/trigger` runs the task prompt now. It is a caller, so it passes the same checks as the execute route.

:::details What the manual trigger answers

- `404`: the caller is outside the trigger grant.
- `503`: no AI provider is configured.
- `202` with a queued status: a rate or concurrency cap is full.
- `429` with a retry header: the action rate limit tripped, or the day's tokens cannot hold the next call.

:::

## Limits

```yaml
limits:
  maxActionsPerMinute: 20 # default 30; stops a runaway loop
  maxTokensPerDay: 150000 # default 200000; bounds the bill
  maxConcurrentTasks: 3 # default 5; matters when many people call it
```

<!-- sovrium:options AgentLimitsSchema -->

The token day resets at midnight UTC, whatever the agent's timezone. Every way of running the agent counts against it, and a restart or a second server on the same database keeps the count.

:::details When a call is refused for the day's budget

- A call starts only if today's spend plus its estimate fits. The estimate is one token per four characters sent, 1,600 per image, plus the longest answer allowed (the agent's `maxTokens`, else `AI_MAX_TOKENS`, else 4,096).
- Refused: `429`, `Daily token budget exhausted for agent '<name>'.`, code `AGENT_DAILY_BUDGET`, and `Retry-After` in seconds to midnight UTC.
- If the day's count cannot be read: `503`.
- A reply with no reported usage, or one stopped or cut off, counts one token per four characters sent and received.
- Embedding a knowledge search is not counted.
- `GET /api/agents/{name}/usage` includes calls still running.

:::

## An allowance for each member

`perMember` caps what each signed-in person spends, so one member cannot use the budget everyone shares.

```yaml
limits:
  perMember:
    tokens: 20000
    period: month # or day; both in UTC
    roles:
      admin: 60000 # the largest applies to a member with several roles
```

Every turn a member starts counts, from the chat, the execute route or the schedule trigger. Automation steps and scheduled runs count toward the agent alone. `GET /api/agents/{name}/usage/me` shows a member her own spend and when it resets.

:::details When a member is refused, or `perMember` is

- Over her allowance: `429` before the provider is called, with `code: "MEMBER_AI_LIMIT"`, a sentence naming the agent, and `resetsAt`. Other members are unaffected.
- The turn that crosses the line finishes, and simultaneous turns may each overshoot by their own cost.
- A stopped or dropped turn counts one token per four characters of her message and the streamed text.
- `usage/me` answers `404` without a session, for an agent she may not chat with, or without `perMember`.
- `perMember` needs `auth`, and every role it lists must exist. `sovrium validate` and `sovrium start` refuse it otherwise.
- The figures belong to the member: her export lists them and erasing her account deletes them. Periods older than 400 days are deleted.

:::

## Sizing a scheduled agent

Work back from the cron. A daily run reading a hundred records might use 20,000 tokens and thirty actions, so a 100,000-token budget covers a bad day but not a runaway. Every fifteen minutes is 96 runs a day: reconsider the schedule before the budget.
