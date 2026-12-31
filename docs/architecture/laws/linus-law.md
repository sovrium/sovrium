# Linus's Law

> Given enough eyeballs, all bugs are shallow.

**Attribution**: Eric S. Raymond, _The Cathedral and the Bazaar_ (1999), naming it after Linus Torvalds.

## What it says

When source code is open and many people inspect it, even subtle bugs are quickly identified — because someone in the crowd will recognize the pattern. The implication: open development surfaces defects faster than closed development.

## When it applies

- Open-source projects with active contributor communities.
- Internal codebases with strong code review culture.
- Public bug bounties and security audits.

## When it does NOT apply (or applies weakly)

- Codebases that are technically open but have no engaged readers (most "open source" is a single maintainer).
- Specialized domains where most readers can't evaluate the code (cryptography, kernel internals).
- Heartbleed-class bugs proved Linus's Law has limits — open code does not guarantee competent inspection.

## Examples

- **Generic**: A widely-used npm package gets a security report within hours of a vulnerable release because hundreds of dependent projects pull and audit it.
- **Sovrium**: The whole repository is public on GitHub, its specs, gates and agent instructions included, which invites external scrutiny. The single-maintainer reality means Linus's Law applies weakly until adoption grows — agents and CI must do the inspection work crowds would do elsewhere.

## Related laws

- [Pesticide Paradox](pesticide-paradox.md) — even with eyeballs, the same bug classes get over-tested while novel ones slip.
- [Bus Factor](bus-factor.md) — Linus's Law is what keeps low-bus-factor projects alive.
- [Hyrum's Law](hyrums-law.md) — many users mean many _kinds_ of usage; both surface bugs and create new "bug" expectations.

## How agents should apply this

Don't assume "it's open source" or "it's reviewed" implies correctness. Ask whether the code has actual readers. When acting as a reviewer, be one of the eyeballs — give the code real inspection, not a rubber stamp.
