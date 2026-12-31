# Metcalfe's Law

> The value of a network is proportional to the square of the number of users.

**Attribution**: Robert Metcalfe, co-inventor of Ethernet (1980, formalized by George Gilder in 1993).

## What it says

A telephone network with N users supports N×(N−1)/2 ≈ N² possible connections. The value-to-users grows quadratically with size. Implication: networks have strong winner-take-all dynamics — small networks are nearly worthless; large ones are nearly irreplaceable.

## When it applies

- Communication networks (phone, email, messaging).
- Social platforms, marketplaces.
- Open-source ecosystems (more contributors → more libraries → more contributors).
- API platforms with cross-integration.

## When it does NOT apply

- Networks where new members add congestion (some peer-to-peer systems).
- Empirical critiques: real network value often grows as N·log(N), not N² (Briscoe, Odlyzko, Tilly, 2006). Quadratic is an over-estimate but the _winner-take-all_ shape still holds.

## Examples

- **Generic**: Fax was worthless with one machine, valuable with thousands, irreplaceable with millions — then irrelevant when email's network surpassed it.
- **Sovrium**: The schema-driven app model has Metcalfe potential — every additional app schema, integration, or theme adds value to all others. Early phases must focus on getting _to_ the network effect (Phase 0 is small precisely so subsequent phases can compound).

## Related laws

- [Gustafson's Law](gustafsons-law.md) — value scaling with size, in the compute domain.
- [Lindy Effect](lindy-effect.md) — long-lived networks compound their advantage.
- [Pareto Principle](pareto-principle.md) — within networks, a small fraction of nodes drive most of the value.

## How agents should apply this

When evaluating a platform/network strategy, ask: "Does this benefit from N²-shaped value growth, or is it linear?" If quadratic, early growth and connection-density matter most. If linear, focus on per-user value instead. Resist applying network-effect framing to things that don't actually network.
