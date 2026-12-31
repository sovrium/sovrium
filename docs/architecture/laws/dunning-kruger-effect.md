# Dunning-Kruger Effect

> The less you know about something, the more confident you tend to be.

**Attribution**: David Dunning and Justin Kruger, _Journal of Personality and Social Psychology_ (1999).

## What it says

People with low ability in a domain cannot accurately assess their own ability — they lack the meta-knowledge to recognize their gaps. Confidence peaks at "knows enough to be dangerous"; it drops as expertise reveals how much there is to know; it rises again with genuine mastery.

## When it applies

- Adopting unfamiliar tools, frameworks, or paradigms.
- Estimating effort in unfamiliar domains.
- Strong opinions formed after a single tutorial or blog post.
- Cross-functional reviews (engineers reviewing UX, designers reviewing security, etc.).

## When it does NOT apply

- Domains where rapid feedback continuously calibrates confidence (e.g., live performance, competitive sports).

## Examples

- **Generic**: A team confidently estimates a Kubernetes migration at 6 weeks, having never operated K8s in production. Six months in, they're still untangling networking edge cases.
- **Sovrium**: An agent confidently asserting the right pattern in a domain it hasn't actually inspected (Effect.ts service composition, Drizzle schema relations) is Dunning-Kruger. The CLAUDE.md "Trust but verify" guidance is explicitly anti-Dunning-Kruger — read the code, don't claim from training data.

## Related laws

- [Confirmation Bias](confirmation-bias.md) — Dunning-Kruger feeds itself by ignoring contrary evidence.
- [Hofstadter's Law](hofstadters-law.md) — the practical estimation symptom.
- [First Principles Thinking](first-principles-thinking.md) — antidote when you suspect you're DKE-ing.
- [Sturgeon's Law](sturgeons-law.md) — much confident bad advice comes from DKE.

## How agents should apply this

When confident about an area you haven't actually inspected, treat that confidence as a flag. Verify by reading code, fetching docs, or running the command before recommending. State uncertainty explicitly: "I haven't read X — let me check before I commit to this answer."
