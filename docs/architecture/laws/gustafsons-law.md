# Gustafson's Law

> It is possible to achieve significant speedup in parallel processing by increasing the problem size.

**Attribution**: John L. Gustafson and Edwin Barsis, _Reevaluating Amdahl's Law_ (1988).

## What it says

Amdahl's Law assumes a _fixed_ problem size. Gustafson observed that real users tend to scale the problem with the resources: more cores → bigger problem, not the same problem solved faster. Under Gustafson's framing, parallel speedup looks much better — the parallel fraction grows with the problem.

## When it applies

- Workloads where bigger inputs are valuable (more data, more users, finer simulations).
- Embarrassingly parallel work (data analytics, rendering, training).
- Cloud-scale processing.

## When it does NOT apply

- Real-time deadlines on a fixed problem ("respond to _this_ request faster") — Amdahl applies, not Gustafson.

## Examples

- **Generic**: A team has 4× more compute. Amdahl says they could finish their existing simulation 3× faster. Gustafson says they instead simulate a problem 4× larger in the same time — getting more value from the resources.
- **Sovrium**: Spec-by-spec TDD processes one PR at a time (Amdahl-bound on the serial PR queue). Adding more agents to the same PR is Brooks's-Law'd. Adding more agents to _more independent PRs_ is Gustafson — scale the problem with the workers, don't pile workers on one task.

## Related laws

- [Amdahl's Law](amdahls-law.md) — the assumption Gustafson relaxes.
- [Brooks's Law](brooks-law.md) — what happens when you ignore Gustafson and pile workers on one task.
- [Metcalfe's Law](metcalfes-law.md) — value scaling with size, in the network domain.

## How agents should apply this

When the user has more resources (more agents, more compute, more time), ask whether the problem can scale to use them — independent specs, larger datasets, broader test coverage — instead of force-applying them to the existing scope.
