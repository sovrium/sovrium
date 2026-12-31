# Parkinson's Law

> Work expands to fill the time available for its completion.

**Attribution**: C. Northcote Parkinson, _The Economist_ (1955).

## What it says

Give a task two weeks and it will take two weeks; give the same task two days and it will often still get done. Available time becomes a target rather than a budget. Also applies to scope: features expand to fill any allotted complexity.

## When it applies

- Time-boxed projects without a strong forcing function.
- "Polish phases" at the end of a release.
- Meeting agendas (a 60-minute meeting fills 60 minutes).
- Code reviews held open until the deadline.

## When it does NOT apply

- Tasks with hard external deadlines and visible failure modes.
- Work where the scope is genuinely unknown — Hofstadter's Law dominates.

## Examples

- **Generic**: A "two-week sprint" for a 3-day feature ends with the team adding nice-to-haves until day 10.
- **Sovrium**: Spec implementation that's "almost done" can drift if no merge deadline is set. The TDD pipeline's serial-processing constraint (one TDD PR active at a time) is a Parkinson antidote — it forces a finish before the next can start.

## Related laws

- [Hofstadter's Law](hofstadters-law.md) — Parkinson is the optimist's failure mode; Hofstadter is the pessimist's.
- [Ninety-Ninety Rule](ninety-ninety-rule.md) — describes where Parkinson's expansion concentrates (the last 10%).
- [YAGNI](yagni.md) — explicit antidote for scope expansion.

## How agents should apply this

When estimating, ask "what's the minimum that ships?" not "what fits in this timebox?" When scope creeps during implementation, name it explicitly: "this is Parkinson — should we ship and iterate, or expand?"
