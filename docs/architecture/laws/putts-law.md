# Putt's Law

> Those who understand technology don't manage it, and those who manage it don't understand it.

**Attribution**: Archibald Putt (pseudonym), _Putt's Law and the Successful Technocrat_ (1981).

## What it says

A satirical observation that engineering organizations stratify into two competence-incompatible groups. The corollary ("Putt's Corollary"): every technical hierarchy in time develops a competence inversion.

## When it applies

- Large enterprises with deep management layers.
- Decisions made far from the people who'll implement or operate them.
- "Architecture astronaut" syndrome — proposals that ignore implementation reality.

## When it does NOT apply

- Founder-led startups with technical leadership.
- Small teams where every manager still ships code.

## Examples

- **Generic**: Executive mandates a rewrite to a new framework "for scalability." The team knows scalability is bottlenecked by a single SQL query that no executive has looked at.
- **Sovrium**: Single-author project — Putt's Law currently doesn't bite. As the project grows, the existing tight loop between vision (docs/vision/VISION.md), spec (user-stories), and code is a guard against it.

## Related laws

- [Peter Principle](peter-principle.md) — explains the mechanism by which the inversion happens.
- [Dilbert Principle](dilbert-principle.md) — a darker complement — incompetents are _deliberately_ moved to management.
- [Conway's Law](conways-law.md) — when management doesn't understand the system, the org chart and the system drift apart.

## How agents should apply this

When a request to "do X for strategic reasons" doesn't match technical reality, surface the gap explicitly with concrete examples — don't silently comply. The user is usually closer to the code than the source of the strategic ask.
