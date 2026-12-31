# Law of Unintended Consequences

> Whenever you change a complex system, expect surprise.

**Attribution**: Sociological observation traceable to John Locke; popularized in the modern form by Robert K. Merton (1936).

## What it says

Complex systems contain feedback loops, hidden dependencies, and emergent behaviors that humans cannot fully model. Any change — even a deliberate, well-reasoned one — will produce some effects you didn't predict. Some are benign; some are catastrophic.

## When it applies

- Production system changes: schema migrations, config tweaks, dependency upgrades, traffic shifts.
- Process and policy changes (changing the review process changes what gets shipped).
- Removing "dead" code that turned out to be quietly load-bearing.

## When it does NOT apply

- Truly isolated changes in systems with no feedback (rare).

## Examples

- **Generic**: A team raises an internal API rate limit to fix one client. Three other clients quietly start hammering the API at the new ceiling, breaking a downstream service.
- **Sovrium**: Changing the layer-based architecture's ESLint boundaries rule (`eslint-plugin-boundaries`) might pass typecheck but break a hidden import path that worked under the old configuration. Always run `bun run quality` after architectural rule changes.

## Related laws

- [Hyrum's Law](hyrums-law.md) — explains why "internal" changes have external consequences.
- [Hofstadter's Law](hofstadters-law.md) — the time-cost cousin of this law.
- [Murphy's Law](murphys-law.md) — Murphy is the consequence of unintended consequences not being addressed.
- [Chesterton's Fence (related principle)](https://en.wikipedia.org/wiki/Chesterton%27s_fence) — don't remove what you don't understand.

## How agents should apply this

Before making non-trivial changes to existing systems, identify what depends on the current behavior. When the answer is unknown, prefer additive changes (new code path) over destructive ones (modifying existing). After every non-trivial change, observe the system before declaring success.
