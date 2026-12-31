# Lehman's Laws of Software Evolution

> Software that reflects the real world must evolve continuously, and that evolution has predictable limits.

**Attribution**: Manny Lehman, IBM and Imperial College London (1974, refined through 1996).

## What it says

Lehman identified eight empirical laws governing how software systems evolve. The most cited:

1. **Continuing Change** — software in active use must keep changing or become less useful.
2. **Increasing Complexity** — without effort, complexity grows; structure decays.
3. **Self Regulation** — the rate of change tends to be self-stabilizing.
4. **Conservation of Organizational Stability** — average effort per release is roughly constant.
5. **Conservation of Familiarity** — too-large changes overwhelm users and developers.
6. **Continuing Growth** — feature content must grow to maintain user satisfaction.
7. **Declining Quality** — perceived quality declines unless rigorously maintained.
8. **Feedback System** — software development is a multi-loop feedback system.

## When it applies

- Long-lived software addressing a moving real-world domain.
- Especially: domain models that mirror business processes (CRM, accounting, scheduling).

## When it does NOT apply

- Frozen software with no active use.
- Tools whose domain is mathematically stable (a `cos()` function doesn't need to evolve).

## Examples

- **Generic**: A 10-year-old SaaS that "stopped maintaining" lost users to refreshed competitors — Continuing Change demanded evolution it didn't deliver.
- **Sovrium**: The configuration-driven model directly addresses Lehman's Continuing Change — apps can evolve via config without code releases. Increasing Complexity is countered by the deliberate phased roadmap and codebase-refactor-auditor.

## Related laws

- [Gall's Law](galls-law.md) — describes how complex systems get to where they are.
- [Technical Debt](technical-debt.md) — the mechanism behind Increasing Complexity and Declining Quality.
- [Zawinski's Law](zawinskis-law.md) — Lehman's "Continuing Growth" taken to its absurd conclusion.

## How agents should apply this

When recommending a feature freeze or "stop adding things," check whether the domain is actually static. When watching code complexity grow over a roadmap, surface it explicitly — Lehman tells you it grows for free unless someone fights it.
