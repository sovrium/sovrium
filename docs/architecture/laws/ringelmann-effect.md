# The Ringelmann Effect

> Individual productivity decreases as group size increases.

**Attribution**: Maximilien Ringelmann, French agricultural engineer, 1913 (rope-pulling experiments).

## What it says

When people work in groups, each person exerts less individual effort than they would alone. Causes: motivation loss ("social loafing"), coordination loss, and diffusion of responsibility.

## When it applies

- Any team task where individual contribution is hard to measure.
- Meetings, code reviews with too many reviewers, design-by-committee.
- Distributed pair/mob programming sessions that drag on.

## When it does NOT apply

- Small teams with clear individual ownership.
- Tasks with visible per-person output (e.g., one author per PR).

## Examples

- **Generic**: A 12-person daily standup where half the team mentally checks out and only 3 people drive decisions.
- **Sovrium**: PR reviews assigned to "the team" often sit untouched; reviews assigned to one named person get done. The fix is named ownership, not bigger review pools.

## Related laws

- [Brooks's Law](brooks-law.md) — Ringelmann is one of the mechanisms behind Brooks.
- [Dunbar's Number](dunbars-number.md) — the threshold beyond which Ringelmann compounds with communication overhead.
- [Price's Law](prices-law.md) — explains why a few do most of the work even before Ringelmann kicks in.

## How agents should apply this

When recommending team-process changes (review pools, mob sessions, group decisions), prefer single-owner accountability. When work stalls in a group, the fix is usually to assign one name, not to add more people.
