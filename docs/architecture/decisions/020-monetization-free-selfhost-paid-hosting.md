# ADR 020: Monetization Strategy — Free Self-Host, Paid Hosting & Services

**Status**: Accepted. D2 is superseded by [ADR 022](./022-admin-dashboard-operational-data-console.md); its sentence on outbound requests was corrected on 2026-12-26 and is amended by [ADR 036 A7](./036-desktop-app-local-development-environment.md#a7-2026-12-26--the-desktop-shell-may-ask-sovrium-cloud-for-its-public-price-amends-d8); D3 reads as [ADR 092](./092-desktop-ai-chat-editor.md) amended it.
**Date**: 2026-06-17
**Decision Makers**: Founder
**Related**: [Native Admin Dashboard as a Read-Only Operational Data Console (ADR-022)](./022-admin-dashboard-operational-data-console.md), [Sovrium Ships as a Free Desktop App (ADR-036)](./036-desktop-app-local-development-environment.md), [Ecoconception as Platform Property (ADR-013)](./013-ecoconception-as-platform-property.md), [The Licence Grant Permits Applications Built With Sovrium and Restricts Competing Platforms (ADR-075)](./075-licence-grant-permits-applications-restricts-competing-platforms.md), [The Desktop App Is an AI Chat Editor (ADR-092)](./092-desktop-ai-chat-editor.md), [VISION.md](../../vision/VISION.md), [LICENSE.md](../../../LICENSE.md)

---

> **Scope of this record.** It holds the principle and what it means for the engine: what may never
> be gated, and why. How the company sequences and prices its offers is not an engineering decision
> and is not recorded here.

---

## Context

Two constraints bound any monetization of Sovrium:

1. **License posture ([LICENSE.md](../../../LICENSE.md))**: BSL 1.1, then Apache 2.0 at the Change Date. All features are free in self-hosted mode: no `.ee.` files, no license keys.
2. **Brand posture ([VISION.md](../../vision/VISION.md))**: digital sovereignty — self-hostable, no mandatory central dependency, frugal by default (SQLite, local storage and Ollama defaults precisely to avoid phone-home).

**The gating problem is structural.** The engine, its console and the desktop app all run on the **operator's own box**. Charging a self-hoster for them requires either a phone-home license check (violates the no-license-keys rule and the no-central-dependency brand) or is simply unenforceable (the operator flips an env flag for free). The escape rule is to _gate only what runs on Sovrium's box, never what runs on the operator's box_, so the only sellable surface is **compute Sovrium runs**, i.e. hosting.

**"Train on all users' usage" is incompatible** with sovereignty and the GDPR (export, erasure, hard-delete rule S5): you cannot honor erasure on data baked into model weights, and centralizing self-hosters' configs betrays the value proposition.

---

## Decisions

### D1: Never gate operator-side compute

No capability that runs on the operator's own instance may be locked behind a license key, paid tier, or remote validation. This includes BYO-LLM AI assistance: a person editing their own config file, on their own machine, with their own model or their own key, is operator-side in every component, so it is free. This extends ADR-013's "no paid tier" stance from ecoconception to the platform as a whole. It is the binding constraint from which the other decisions follow; where one of them and D1 disagree, D1 wins.

### D2: The Admin MCP + schema-edit surface is the FREE flagship

**Superseded by [ADR 022](./022-admin-dashboard-operational-data-console.md).** The surface this decision named, the Admin MCP config-mutation tools and the `/api/admin/schema/*` schema-edit API, was removed from self-hosted Sovrium when it went config code-only. What is free is the **whole self-hosted product**: the config→app generator and the auto-mounted admin operational data console.

One consequence stands on its own: nothing about an app or its users leaves the operator's server unless the operator configures it to. The one outbound request a default install of the engine makes is the anonymous daily release check to GitHub ([ADR-036 A5](./036-desktop-app-local-development-environment.md#a5-2026-12-08--the-engine-may-check-for-a-new-release-and-published-advisories-amends-d8)): it carries no identity and no app data, and `SOVRIUM_UPDATE_CHECK=off` turns it off. A default install of the desktop app makes a different one: at launch its shell asks `sovrium.com/desktop/latest.json`, which redirects to GitHub Releases, for the latest version ([ADR-036 D8](./036-desktop-app-local-development-environment.md#d8-distribution-is-github-releases-behind-sovriumcom-urls-and-the-updater-key-is-custodial)). It carries no identity and no app data either, and the "Check for Sovrium updates" switch in the app's Settings turns it off. The engines the shell runs make no release check of their own.

> **CORRECTED 2026-12-26**: the sentence on outbound requests read _"The one outbound request a default install makes is the anonymous daily release check to GitHub"_. That is true of an engine install and was never true of a default desktop install, whose shell has checked for its own updates under ADR-036 D8 all along. The sentence is now limited to the engine and names the shell's check beside it. Nothing new is authorised: this corrects the record, not the behaviour.

> **AMENDED 2026-12-26** (founder ruling, DEC-2119 ruling 13, recorded as [ADR-036 A7](./036-desktop-app-local-development-environment.md#a7-2026-12-26--the-desktop-shell-may-ask-sovrium-cloud-for-its-public-price-amends-d8)), **in force from the first release in which Sovrium Cloud can be bought**: from that release the desktop shell makes a second request of its own. When the AI step is displayed, it asks Sovrium Cloud for its public price, and sends nothing about the person, the computer, the apps or the words typed; the server sees the network address, as with any request. With "Check for Sovrium updates" switched off, the price is read only when the person presses to see it. Before that release the request does not exist and nothing of it is built, so the paragraph above describes every earlier release in full. The engine asks for no price in any release, and the tagline holds: nothing about the app or its users leaves unless the operator configures it to.

### D3: Monetize operating it, not having it (open-core hosting)

Revenue comes only from compute and labor Sovrium provides:

- **Managed hosting (Sovrium Cloud)** — hosting and domains, no-install onboarding, backups, restore and rollback, **managed AI** with no key to bring (also offered as a provider inside the desktop app), **team editing**, and **hosted AI editing over remote MCP** for web chat assistants. Sovrium Cloud hosts each app as its own single-app instance, and everything the fleet needs from the binary ships free under D1: only the control plane is private. See [ADR-041](./041-sovrium-cloud-fleet-systemd-per-app.md).
- **Services** — building and operating Sovrium apps for customers.
- **Support.**

**The desktop chat editor on the person's own local model or own key is free under D1** and may not be added to this list. There is no visual config editor anywhere, paid or free ([ADR-092](./092-desktop-ai-chat-editor.md)), and the self-hosted product accepts no config mutation over HTTP ([ADR-041](./041-sovrium-cloud-fleet-systemd-per-app.md)).

### D4

Withdrawn. The number is not reused.

### D5: No central training on user data

Sovrium does not train models on aggregated user or self-host usage data. AI quality comes from prompting, the AppSchema and JSON Schema as context, and few-shot examples drawn from Sovrium's **own public** configs. Any future fine-tuning uses only Sovrium's own public corpus, never customer data. Opt-in telemetry, if ever introduced, is Cloud-tenant-only with explicit consent — never from self-hosted installs.

---

## Rationale

- **Constraint-honest**: D1 is the only rule that keeps monetization compatible with both the BSL "no license keys / free self-hosted" guarantee and the no-phone-home sovereignty brand simultaneously. Where compute physically runs — not what a feature is called — determines what is sellable.
- **Dodges the GDPR/sovereignty trap**: D5 removes the erasure-vs-weights contradiction and keeps the brand intact.

---

## Consequences

- Monetization never contradicts the license or the vision; no license-key machinery is ever introduced. A change that adds a license check, a billing call or a phone-home to `src/` is refused on this record.
- A capability of the engine is free for everyone, whatever Sovrium sells around it.
- The licence protects D3's territory by its terms, not by a mechanism: see the Competing Offering definition in [ADR-075](./075-licence-grant-permits-applications-restricts-competing-platforms.md).

---

## Alternatives Considered

1. **Paid native AI editor (Sovrium-hosted model, license-key unlocked)** — rejected: requires gating operator-side compute (violates D1), and the "train on all usage" plan contradicts sovereignty and the GDPR (D5).
2. **Paid Admin MCP / schema-API access (key-gated)** — rejected: the MCP server runs on the operator's box; gating it needs a phone-home check or is unenforceable.
3. **Premium / paid schema-tool tiers** — rejected: a self-hoster can compile the "paid" tools from BSL source; reintroduces the D1 gating problem.
