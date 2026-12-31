---
name: sovrium-automations
description: 'Use when building, reviewing or debugging automations in a Sovrium app: triggers and actions, connections and secrets for outside services, signing flows, retries, timeouts, duplicates, loops, failed runs, notifications and digests. Triggers include "when a record changes", "send an email when", "sync with", "call this API", "webhook", "every night", "sovrium library add recipe", "send this contract for signature", "the automation fired twice", "why did this run fail".'
license: BSL-1.1
metadata:
  author: sovrium
  version: '2.0.0'
---

# Sovrium automations

An automation will run twice, meet a slow service and fail in ways you did not expect. Design for that.

## With only the edit operations

`add_automation` (`sovrium-app`) makes one that emails or sets a detail, on an add, a change, a schedule or by hand; `change` and `remove` act on it. A detail it needs is `add_field`. Anything else (Slack, a webhook): say plainly you cannot make it here and that nothing was changed; offer nothing in its place. Call only the tools you were given.

## In a terminal: the loop

1. Look for a recipe first: `sovrium library search <provider or task>`, then `sovrium library add <id> --dry-run`. Read what it writes; replace every placeholder.
2. Write the automation in the config, under `sovrium-app`'s developer loop.
3. Run `sovrium validate`. Fix and repeat until it passes. Passing is not proof it works.
4. Test on one record: `sovrium automations test <name> --input <file>`. It has real side effects.
5. Read the run: `GET /api/automations/runs?automationName=<name>`, then the run by id.
6. Check the effect in the records or the outside system, not only the run status.
7. Fire it again with the same input. Nothing may be duplicated. Only then widen the condition.

Manual, in a terminal: `sovrium docs automations`, `sovrium docs automation-triggers`, `sovrium docs automation-actions`, `sovrium docs automation-integrations`.

## Rules

- A record trigger on update names its `watchFields`. Never "any change".
- No action writes a field its own trigger watches, unless a condition makes the second run do nothing. Sovrium does not catch this loop for you.
- "Fire once per record": check `previousRecord`, or a flag the automation sets.
- Every outside call sends an idempotency key built from the record id and the event. Prefer setting a value to incrementing one.
- Every HTTP call and code step has a timeout.
- Retry only what can pass later: timeouts, `429`, `5xx`. Never a `4xx` validation error. Keep `maxAttempts` low; a payment or an email retries once at most, with an idempotency key.
- `continueOnError` only on a step nothing later reads.
- A key or token is never written in the config. Put it in a connection (`$connection.NAME`) or `$env.NAME`, declared in the `env` block, its value in `.env`.
- A webhook in is authenticated and has a `deduplicationKey`.
- Batch notifications with a `digest`. Without SMTP an email is logged, not sent, and the run still looks green.
- Payroll, health or banking data: `confidential: true`.
- A signing flow's `evidence.keep` and `evidence.basis` come from the person who runs the app, never from you.

## Report

Name each automation, its trigger, the run you fired and its effect. End with `Decisions to record: <title — touches>` per choice a future operator would ask about (a disabled automation, a trade-off left in place), or `Decisions to record: none`.

## References

- [references/checklist.md](references/checklist.md): every check, in full.
- [references/reliability.md](references/reliability.md): read before calling any outside service.
- [references/loops.md](references/loops.md): read when an automation writes to a table an automation watches.
- [references/notifications.md](references/notifications.md): read before sending email or notifications.
- [references/signing-flows.md](references/signing-flows.md): read before sending a document for signature.
- [references/triggers-and-actions.generated.md](references/triggers-and-actions.generated.md): every option.
- [references/sources.md](references/sources.md): where these practices come from.
