# First Principles Thinking

> Breaking a complex problem into its most basic elements, then building up from there.

**Attribution**: Aristotle (Greek philosophy); modern use popularized by Elon Musk and others as an antidote to reasoning by analogy.

## What it says

Reasoning by analogy says "this looks like X, do what X does." Reasoning from first principles says "what do we actually know is true here?" — and rebuilds from there. The first is fast and often correct; the second is slow but breaks through where analogy fails.

## When it applies

- Stuck on a problem where the obvious approaches fail.
- Inheriting a system whose decisions you don't understand.
- Cost analysis ("can we do this 10× cheaper?").
- Architectural rewrites of significant scope.

## When it does NOT apply

- Routine work where existing patterns are demonstrably correct (don't reinvent every loop).
- Time-pressured decisions — analogy is faster.

## Examples

- **Generic**: SpaceX questioned "why does a rocket cost $100M?" Decomposed to materials cost (~$2M) — the gap was reusability and scale, not physics. First-principles got them to reusable rockets.
- **Sovrium**: When tempted to add a "standard" framework feature (Redux for state, GraphQL for API), apply first principles: what specific problem do we have, and what's the minimum that solves it? Often the answer is much smaller than the standard pattern.

## Related laws

- [KISS](kiss-principle.md) — first principles often produce simpler answers than analogy.
- [YAGNI](yagni.md) — first principles reveal what's actually needed.
- [Inversion](inversion.md) — companion thinking technique.
- [Confirmation Bias](confirmation-bias.md) — first principles is the bias-resistant mode.

## How agents should apply this

When the user is stuck or unhappy with the obvious solution, propose decomposing to first principles: what are the actual constraints, the actual data shapes, the actual user need? Resist applying patterns by name; apply them by mechanism.
