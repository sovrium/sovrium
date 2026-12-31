# Fallacies of Distributed Computing

> Eight false assumptions that designers of distributed systems often make.

**Attribution**: L. Peter Deutsch and others at Sun Microsystems (1994, expanded 1997).

## What it says

The eight fallacies (each is FALSE in real distributed systems):

1. The network is reliable.
2. Latency is zero.
3. Bandwidth is infinite.
4. The network is secure.
5. Topology doesn't change.
6. There is one administrator.
7. Transport cost is zero.
8. The network is homogeneous.

## When it applies

- Any system with two or more processes communicating over a network.
- Microservices, mobile apps, browser-server interactions, multi-region deployments.

## When it does NOT apply

- Single-process systems with all communication in-memory.

## Examples

- **Generic**: A retry loop with no backoff and no max retries. Assumes the network is reliable AND latency is zero — when both fail, the loop becomes a self-DDoS.
- **Sovrium**: API routes that fetch from external services (Anthropic, OpenAI, S3) must explicitly handle: timeouts (latency ≠ 0), retry/backoff (network ≠ reliable), authentication (network ≠ secure), and quotas (bandwidth ≠ infinite). Effect.ts's structured error handling makes these explicit instead of implicit.

## Related laws

- [CAP Theorem](cap-theorem.md) — the partition fallacy in formal form.
- [Murphy's Law](murphys-law.md) — every fallacy assumes Murphy is wrong.
- [Law of Unintended Consequences](law-of-unintended-consequences.md) — fallacies surface as production surprises.

## How agents should apply this

When reviewing or writing code that crosses a network boundary, run through all eight fallacies. For each, ask: "What does this code do when this assumption fails?" Missing handling is a defect, even if tests pass under "the happy path."
