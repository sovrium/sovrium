# Conway's Law

> Organizations design systems that mirror their own communication structure.

**Attribution**: Melvin Conway, 1967.

## What it says

The architecture of a software system reflects the social structure of the team(s) that build it. A four-team org will produce a four-module system; siloed teams produce systems with brittle integration points where the silos meet.

## When it applies

- Whenever a system is built by more than one person or team.
- Strongest at module/service boundaries — they tend to align with team boundaries.
- During org changes — system architecture will drift to match the new structure.

## When it does NOT apply

- Solo projects (no communication structure to mirror).
- Greenfield prototypes built without coordination.

## Examples

- **Generic**: A company splits backend and frontend into separate teams. Six months later the API is awkward and over-fetches data — because the teams negotiated the contract once and rarely talked again.
- **Sovrium**: The 4-layer architecture (presentation / application / domain / infrastructure) only stays clean because there is one author enforcing it. If responsibilities split across people without shared discipline, the layers will leak at the seams.

## Related laws

- [Galls Law](galls-law.md) — complex systems evolve from working simple ones; org structure shapes that evolution.
- [Brooks's Law](brooks-law.md) — adding people changes the communication graph, which by Conway changes the system.
- [Bus Factor](bus-factor.md) — when communication routes through one person, the system mirrors that bottleneck.

## How agents should apply this

When proposing a new module, service, or layer split, ask: "Does this boundary match how the work is actually communicated?" If not, the boundary will erode. When reviewing a system that "feels wrong," check whether the org chart explains the awkwardness before blaming the design.
