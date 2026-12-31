# Brooks's Law

> Adding manpower to a late software project makes it later.

**Attribution**: Fred Brooks, _The Mythical Man-Month_ (1975).

## What it says

New people need ramp-up time, training pulls existing developers off the critical path, and communication overhead grows quadratically with team size. So adding people to a slipping project usually slows it further before it speeds it up — and may never net positive.

## When it applies

- Late-stage projects with tight deadlines.
- Tasks that cannot be cleanly partitioned (most non-trivial coding work).
- Domains with high context cost — the new person needs weeks of ramp before they ship.

## When it does NOT apply

- Genuinely embarrassingly parallel work (independent test writing, documentation, simple bug fixes from a queue).
- Very early projects where onboarding cost is small relative to remaining timeline.

## Examples

- **Generic**: A 6-week project slips to week 8. Manager adds 3 engineers. Result: week 12 delivery — the original team spent 2 weeks onboarding the new ones.
- **Sovrium**: Asking a second agent to "help" finish a TDD spec already in progress often duplicates work, conflicts on uncommitted files, and net-slows the spec — the concurrent-agent-safety rules in CLAUDE.md exist because of exactly this dynamic.

## Related laws

- [Conway's Law](conways-law.md) — adding people changes the communication graph, which reshapes the system.
- [Hofstadter's Law](hofstadters-law.md) — the slippage that triggers the urge to add people is itself baked in.
- [Ringelmann Effect](ringelmann-effect.md) — bigger groups produce less per-person.

## How agents should apply this

When a user proposes "let's parallelize this with another agent" on tightly-coupled work, push back: surface the integration cost. Recommend serializing or splitting along genuinely independent seams. Never suggest adding agents as a way to "catch up" on a single coupled task.
