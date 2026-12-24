# Agent Member Allowance

> Cap what each signed-in person spends on an agent, per day or per month, so one member cannot use the budget everyone shares.

Use when the person asks: "give each employee 20,000 tokens a month with the assistant", "admins get a bigger AI allowance", "how much of my AI allowance is left?".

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
      perMember:
        tokens: 20000
        period: month # or day; both in UTC
        roles: { admin: 60000 } # the largest applies to a member with several roles
```

## Constraints

- Every turn a member starts counts: from the chat, the execute route or the schedule trigger. Automation steps and scheduled runs count toward the agent alone.
- Over her allowance: `429` before the provider is called, with `code: "MEMBER_AI_LIMIT"`, a sentence naming the agent, and `resetsAt`. Other members are unaffected.
- The turn that crosses the line finishes, and simultaneous turns may each overshoot by their own cost.
- A stopped or dropped turn counts one token per four characters of her message and the streamed text.
- `perMember` needs `auth`, and every role it lists must exist. `sovrium validate` and `sovrium start` refuse it otherwise.
- The figures belong to the member: her export lists them and erasing her account deletes them. Periods older than 400 days are deleted.

## Prove it live

`GET /api/agents/support-agent/usage/me` shows a member her own spend and when it resets. It answers `404` without a session, for an agent she may not chat with, or without `perMember`.
