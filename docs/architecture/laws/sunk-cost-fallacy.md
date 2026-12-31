# Sunk Cost Fallacy

> Sticking with a choice because you've invested time or energy in it, even when walking away would help you.

**Attribution**: Behavioral economics, Kahneman & Tversky's prospect theory (1979); the term itself predates them.

## What it says

Humans struggle to abandon investments — we double down rather than admit a loss. The cost already paid is gone regardless of the next decision; only future costs and benefits should drive the choice. But we feel otherwise.

## When it applies

- "We've spent six months on this rewrite, we have to ship it."
- "We picked this library a year ago, we can't switch now."
- "I've been debugging this for a day, I'll figure it out eventually."
- Any "we're committed" reasoning that ignores current evidence.

## When it does NOT apply

- Genuine path dependencies where the sunk cost has produced real artifacts you'd lose by switching (institutional knowledge, integrations).

## Examples

- **Generic**: A team has spent 4 months migrating from PostgreSQL to MongoDB. The migration is half done. They've discovered MongoDB is wrong for their query patterns. The sunk cost says "finish anyway." The right call is to assess remaining cost vs benefit _forward_ and possibly abandon.
- **Sovrium**: A spec PR that has been in `manual-intervention` for weeks should be re-evaluated against current code state, not "we've put in too much to close it." Sometimes the right call is to close, regenerate the spec, and start clean.

## Related laws

- [Lindy Effect](lindy-effect.md) — counterpoint — long survival is itself evidence to keep investing.
- [Confirmation Bias](confirmation-bias.md) — we'll find evidence to justify continuing.
- [Inversion](inversion.md) — antidote — ask "what would we do if starting fresh today?"

## How agents should apply this

When evaluating "should we continue X?", ignore prior cost. State what's left to invest, what value remains achievable, and whether starting over (or stopping) would beat continuing. When a user is committed to a path, gently surface the sunk-cost frame: "What would you do if you arrived here today with no history?"
