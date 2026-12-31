# The Lindy Effect

> The longer something has been in use, the more likely it is to continue being used.

**Attribution**: Albert Goldman (1964); popularized by Nassim Nicholas Taleb in _Antifragile_ (2012).

## What it says

For non-perishable things (ideas, books, technologies, institutions), each additional year of survival is evidence of robustness. A tool 30 years old is statistically likely to last another 30; a tool 6 months old has uncertain longevity.

Inverts naive intuition: "newer is better" is often false. Older = filtered.

## When it applies

- Technology selection — choosing a 25-year-old database is lower-risk than a 2-year-old one.
- Programming languages, paradigms, libraries.
- Engineering practices (TDD, code review, CI) — all Lindy-survivors.

## When it does NOT apply

- Things in active obsolescence (CRT monitors, fax). Lindy is statistical, not deterministic.
- Genuinely novel categories where no Lindy data exists yet.

## Examples

- **Generic**: PostgreSQL (1996) is a safer bet than the database that launched last year. SQL itself (1974) is safer than the latest query DSL.
- **Sovrium**: Sovrium's core stack is Lindy-aware: PostgreSQL, React, TypeScript — all 10+ year survivors. The bets on newer tech (Bun, Effect.ts, Better Auth) are deliberate, smaller, and made with an exit plan if the tech doesn't make it past its hype cycle.

## Related laws

- [Hype Cycle & Amara's Law](hype-cycle-amaras-law.md) — Lindy filters survivors of hype cycles.
- [Sturgeon's Law](sturgeons-law.md) — Lindy is one of the better filters for the 90% crap.
- [Sunk Cost Fallacy](sunk-cost-fallacy.md) — Lindy gives a _legitimate_ reason to favor the existing — be careful not to confuse with sunk-cost rationalization.

## How agents should apply this

When recommending a library or pattern, prefer the older option when it solves the problem, and explain Lindy as part of the rationale. When the user proposes a brand-new tool, ask what makes it worth Lindy-betting against.
