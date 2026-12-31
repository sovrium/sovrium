# Kernighan's Law

> Debugging is twice as hard as writing the code in the first place. Therefore, if you write the code as cleverly as possible, you are, by definition, not smart enough to debug it.

**Attribution**: Brian Kernighan, _The Elements of Programming Style_ (1974, with P.J. Plauger).

## What it says

Clever code maxes out your cognitive capacity at write-time. Debugging requires more capacity than writing. Therefore: leave headroom. Write code at less than your peak cleverness so you (or someone else) can debug it later under stress.

## When it applies

- Production code that will be debugged at 3am.
- Any code touched by more than the original author.
- Algorithm-heavy code (parsers, compilers, optimizers).

## When it does NOT apply

- Code-golf, demo code, throwaway exploration.

## Examples

- **Generic**: A regex packed with backreferences and lookaheads "works" but no one (including the author) can later modify it confidently. Replace with a simpler parser even if it's longer.
- **Sovrium**: Effect.ts can produce dense one-liner pipelines. Spreading them into named generator-style `Effect.gen` blocks (which the project favors) trades cleverness for debuggability.

## Related laws

- [KISS](kiss-principle.md) — same wisdom, focused on design.
- [Principle of Least Astonishment](principle-of-least-astonishment.md) — clever code astonishes; debugging requires non-astonishment.
- [Boy Scout Rule](boy-scout-rule.md) — when you do encounter clever code, simplify on your way out.

## How agents should apply this

Default to readable over clever. When you write a one-liner that took thought, ask if a 5-liner would communicate intent better. When reviewing PRs, flag clever code as a debuggability risk even if it's correct today.
