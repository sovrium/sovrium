# CAP Theorem

> A distributed system can guarantee at most two of: Consistency, Availability, and Partition tolerance.

**Attribution**: Eric Brewer, ACM PODC keynote (2000); formal proof by Gilbert and Lynch (2002).

## What it says

In a distributed system experiencing a network partition, you must choose between consistency (every read returns the latest write) and availability (every request gets a non-error response). Partition tolerance is not optional in any real network — partitions happen — so the practical choice is C-vs-A under partition.

## When it applies

- Multi-node databases, replicated stores, distributed caches.
- Designing replication strategies, leader election, consensus protocols.
- Microservice architectures with cross-service data dependencies.

## When it does NOT apply

- Single-node systems (no partitions possible).
- Systems where "good enough" eventual consistency is acceptable and explicitly chosen.

## Examples

- **Generic**: A bank's ledger picks CP — it would rather refuse a transfer than risk double-spending. A social media feed picks AP — stale likes are fine if the feed stays responsive.
- **Sovrium**: PostgreSQL with primary-replica setup is CP — under partition, replicas refuse stale reads. Future-multi-region Sovrium deployments need an explicit CAP choice per data type (e.g., user sessions could go AP, billing must be CP).

## Related laws

- [Fallacies of Distributed Computing](fallacies-of-distributed-computing.md) — companion catalog of distributed-system pitfalls.
- [Tesler's Law](teslers-law.md) — consistency complexity cannot be eliminated, only shifted.
- [Law of Unintended Consequences](law-of-unintended-consequences.md) — wrong CAP choice surfaces during outages, not design.

## How agents should apply this

For any distributed-system question, name the CAP choice explicitly. Resist designs that vaguely promise both C and A — they're hiding the trade-off. When proposing a sync/replication strategy, state which property is sacrificed during partition and why that's acceptable for this data.
