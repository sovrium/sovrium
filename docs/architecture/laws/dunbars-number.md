# Dunbar's Number

> There is a cognitive limit of about 150 stable relationships one person can maintain.

**Attribution**: Robin Dunbar, anthropologist (1990s).

## What it says

Humans can maintain ~150 meaningful social connections. Beyond that, relationships become transactional and trust degrades. Sub-tiers exist too: ~5 close confidants, ~15 trusted, ~50 friends, ~150 acquaintances.

## When it applies

- Team and org sizing — engineering orgs above 150 need formal communication structures because informal trust networks break down.
- Open-source maintainer burnout — one maintainer cannot personally relate to thousands of contributors.
- Codebase ownership — one engineer cannot deeply know more than ~150 files of significance.

## When it does NOT apply

- Loose, transactional contact (followers, customers, broadcast audiences) — these can scale indefinitely.

## Examples

- **Generic**: A 200-person engineering org with no formal teams produces incoherent design — nobody knows whom to ask for what.
- **Sovrium**: The codebase deliberately stays under one author's cognitive load. As the project grows past one maintainer's Dunbar-tier-1 capacity for files, formal documentation (`docs/`, ADRs) becomes load-bearing.

## Related laws

- [Conway's Law](conways-law.md) — Dunbar's number bounds how big a team can be before Conway forces a structural split.
- [Brooks's Law](brooks-law.md) — communication cost growth past Dunbar's limit is what makes Brooks bite.
- [Bus Factor](bus-factor.md) — when knowledge is concentrated in few heads, Dunbar tiers describe the brittleness.

## How agents should apply this

When proposing changes that expand surface area (new modules, new docs, new patterns), ask whether one human can still hold the whole picture. If not, propose a structural split or a documentation index before adding more.
