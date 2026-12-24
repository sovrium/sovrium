# Agent Limits

> Cap what an agent may consume once nobody is watching: actions per minute, tokens per day and tasks at once.

Use when the person asks: "make sure the assistant can't run up a huge AI bill", "stop the agent if it loops", "limit the agent to 150,000 tokens a day", "the agent says its daily budget is exhausted".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
agents:
  - name: support-agent
    role: member
    systemPrompt: You answer support questions.
    limits:
      maxActionsPerMinute: 20 # default 30; stops a runaway loop
      maxTokensPerDay: 150000 # default 200000; bounds the bill
      maxConcurrentTasks: 3 # default 5; matters when many people call it
```

<!-- sovrium:options AgentLimitsSchema -->

## Constraints

- The token day resets at midnight UTC, whatever the agent's timezone. Every way of running the agent counts against it, and a restart or a second server on the same database keeps the count.
- A call starts only if today's spend plus its estimate fits. The estimate is one token per four characters sent, 1,600 per image, plus the longest answer allowed (the agent's `maxTokens`, else `AI_MAX_TOKENS`, else 4,096).
- Refused: `429`, `Daily token budget exhausted for agent '<name>'.`, code `AGENT_DAILY_BUDGET`, and `Retry-After` in seconds to midnight UTC.
- If the day's count cannot be read: `503`.
- A reply with no reported usage, or one stopped or cut off, counts one token per four characters sent and received.
- Embedding a knowledge search is not counted.
- A cap per signed-in member: **Agent Member Allowance**.

## Prove it live

`GET /api/agents/support-agent/usage` shows today's spend, calls still running included. Set `maxTokensPerDay: 1000` and chat twice: the second turn answers `429` with `AGENT_DAILY_BUDGET`.
