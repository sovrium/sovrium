# ADR 075: The Licence Grant Permits Applications Built With Sovrium and Restricts Competing Platforms

**Status**: Accepted
**Date**: 2026-12-09
**Decision Makers**: Founder
**Related**: [ADR-020](./020-monetization-free-selfhost-paid-hosting.md) (monetization: free self-host, paid hosting and services; cross-linked there) · [ADR-041](./041-sovrium-cloud-fleet-systemd-per-app.md) (Cloud's fleet is one process per app) · [ADR-185](./185-customer-organisations-on-better-auth.md) (one app may serve many customer organisations) · [ADR-036](./036-desktop-app-local-development-environment.md) (the free desktop app and local config editing) · [LICENSE.md](../../../LICENSE.md) · [VISION.md](../../vision/VISION.md) · [PRODUCT.md](../../../PRODUCT.md)

---

## Context

Sovrium is licensed under the Business Source License 1.1. Until this record, its Additional Use
Grant read:

> You may not use the Licensed Work to provide a hosted or managed service to third parties where
> the Licensed Work or a substantial portion of its functionality provides the primary value of
> such service.

with, among its restricted examples, "Embedding Sovrium as the core feature of a SaaS platform
offered to third parties" and "Providing managed Sovrium instances to customers as a commercial
offering". `VISION.md` said the same thing from the product side: Sovrium was "Not for: building a
SaaS product to sell".

That wording caught a segment it was never meant to catch. **An instance runs one
configuration, and customers are data in it**: letting those customers create or change a
configuration is what stays restricted. A vendor who builds a vertical SaaS with Sovrium (say, a
booking tool for physiotherapists) and sells it runs one instance per customer, or one app that
serves them all. Read
literally, that vendor operates "managed Sovrium instances" for third parties, and Sovrium
arguably provides the "primary value" of the service. So the grant read as restricting them.

> **Amended 2026-12-23** (founder ruling of 2026-12-22, [ADR-185](./185-customer-organisations-on-better-auth.md)). This paragraph said that an
> instance has no tenancy: one app, one Better Auth organization, one database. One app may now
> serve many customer organisations. The licence does not change: customers are data in one config, and
> the restriction on customers creating configurations stays.

That vendor does not compete with Sovrium. They sell their application, not a way to build
applications; their customers never touch a Sovrium configuration.

What the licence does protect is the territory of ADR-020 D3: operating Sovrium for others.

## Decision

### D1 — The grant permits any use except a Competing Offering

The Additional Use Grant in `LICENSE.md` now reads:

> You may use the Licensed Work for any purpose, including in production and to build, host and
> sell access to your own applications that run on it, except that you may not make a Competing
> Offering.

### D2 — A Competing Offering is defined by what it offers third parties

Quoted from `LICENSE.md`:

> A "Competing Offering" is a product or service, offered to third parties, that:
>
> - (a) hosts or manages the Licensed Work to run applications built for or by those third parties;
> - (b) lets those third parties create or modify a configuration of the Licensed Work; or
> - (c) makes the Licensed Work itself available to them as a hosted service, under its own name or
>   another, including by white-labelling or reselling it.
>
> An application you build with the Licensed Work and offer to your customers as-is is not a
> Competing Offering, however many instances of it you run and wherever you run them. Your
> customers using the features that application provides, including settings it stores as data,
> is not them modifying a configuration of the Licensed Work. Use of the Licensed Work on a service
> operated by the Licensor is always permitted.

and `LICENSE.md` defines a "configuration of the Licensed Work" as the files the Licensed Work
reads to generate an application (such as `app.yaml` or `app.ts` and the files they include).

### D3 — The line, case by case

| Case                                                                                                     | Status                 |
| -------------------------------------------------------------------------------------------------------- | ---------------------- |
| Your own application, offered as-is to your customers (any number of instances, self-hosted or on Cloud) | Permitted              |
| Internal apps, client deployments the client self-hosts, anything on Sovrium Cloud                       | Permitted (as before)  |
| Hosting or managing, for a third party, an application built for or by that third party                  | Restricted (as before) |
| Letting third parties create or modify a Sovrium configuration (app builder, config editor)              | Restricted             |
| White-labelling or reselling the engine itself                                                           | Restricted             |

### D4 — Commercial licences

Commercial licences are a line in the licence FAQ of `LICENSE.md` (license@sovrium.com).

## Rationale

- **The restriction now follows the competition, not the architecture.** "One instance per
  customer" or one app for all of them is a deployment choice; it says nothing about whether the
  operator competes with Sovrium. The new test asks what the third party receives: an application (fine),
  or the means to host, build or configure applications (a Competing Offering).
- **It protects exactly ADR-020 D3's territory.** (a) covers managed hosting, and building and
  running apps for clients; (b) covers any config editor or app builder; (c) covers reselling and
  white-labelling.
- **It keeps D1 of ADR-020 intact.** No licence key, no phone-home: the grant is enforced by its
  terms, like every BSL grant.

## Consequences

**Positive**

- SaaS vendors building with Sovrium need no commercial licence and no negotiation.
- The FAQ answers the question they actually ask ("Can I build a SaaS product with Sovrium and
  sell it? Yes").
- The restricted examples now name the competing products (managed hosting, app builders, config
  editors, white-label resale) instead of describing a deployment shape.

**Trade-offs and obligations**

- **The new grant applies per version.** The BSL "applies separately for each version of the
  Licensed Work". Every version published before this change keeps the old grant; the new one
  starts with the next release that ships this `LICENSE.md`. A vendor on an older version who
  wants the new terms upgrades.
- **The release stamper reads this file.** `scripts/release/release-metadata.ts` rewrites three
  anchors in `LICENSE.md` (the `**Change Date**` line, the FAQ's `On **Month D, YYYY**` sentence and
  its `wait until the Change Date (YYYY-MM-DD)` phrase); an edit of the licence keeps all three in
  shape, and `release-metadata.test.ts` holds that.

## Alternatives Considered

1. **Keep the old grant and answer SaaS vendors case by case** — rejected: the deterrent is the
   published wording, not the answer a vendor would get by writing in. Most never write.
2. **A paid "SaaS builder" licence** — rejected: it monetizes having Sovrium rather than operating
   it (ADR-020 D3).
3. **Permit SaaS only on Sovrium Cloud** — rejected: it makes self-hosting a vertical SaaS a licence
   question, contradicting the sovereignty posture (ADR-020 D1); Cloud stays the convenient choice,
   not the mandatory one.
