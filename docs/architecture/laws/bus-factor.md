# Bus Factor

> The minimum number of team members whose loss would put the project in serious trouble.

**Attribution**: Folk software-engineering adage, popularized in the 2000s. Sometimes called "truck factor" or "lottery factor."

## What it says

If your project would stall when N people leave, your bus factor is N. A bus factor of 1 means a single person walking away ends the project. Higher is better; 1 is fragile, 3+ is healthy.

## When it applies

- Every codebase, every team, every open-source project.
- Especially acute for solo-maintained tools that others depend on.
- Critical operational knowledge (deployment secrets, "tribal" debugging tricks).

## When it does NOT apply

- Truly throwaway prototypes whose loss would cost nothing.

## Examples

- **Generic**: A 50-engineer org has bus factor 1 for billing — one engineer wrote it 5 years ago and it's barely been touched.
- **Sovrium**: Documentation discipline (`docs/`, `CLAUDE.md`, ADRs, user stories) is the deliberate hedge — it lets a future maintainer or an agent re-derive context without the original author.

## Related laws

- [Dunbar's Number](dunbars-number.md) — sets the upper bound on how many people can deeply know one system.
- [Conway's Law](conways-law.md) — bus factor often mirrors team boundaries.
- [Price's Law](prices-law.md) — predicts that bus factor will be low by default.

## How agents should apply this

When making changes, always update the docs that would let someone else (or another agent) re-derive the change later. Resist "I'll just remember this" — assume you won't be the next maintainer.
