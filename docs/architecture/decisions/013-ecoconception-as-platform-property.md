# ADR 013: Ecoconception as Platform Property

**Status**: Accepted. D3 is superseded and D1 reframed by [ADR-023](./023-performance-first-default-ecoconception-opt-in.md).
**Date**: 2026-05-09
**Decision Makers**: Architecture Review
**Partially Superseded By**: [ADR 023: Performance-First by Default; Ecoconception is Opt-In](./023-performance-first-default-ecoconception-opt-in.md)
**Related**: [Console Logging Policy (ADR-008)](./008-console-logging-policy.md), [Testing Trophy Strategy (ADR-010)](./010-testing-trophy-strategy.md), [MCP Custom Implementation (ADR-011)](./011-mcp-custom-implementation.md), [Ecoconception Pattern](../patterns/ecoconception.md)

---

> **Partially superseded by [ADR 023](./023-performance-first-default-ecoconception-opt-in.md) (2026-06-26).** A founder decision **inverts the default direction**: Sovrium is now **performance- and comfort-first by default**, with environmental frugality as an **opt-in** posture. This **supersedes D3 ("Frugal-by-default") below** — the `ECO_*` frugality levers now default to the experience-first setting and operators opt _in_ to frugality, the inverse of D3's "operators opt _out_, never in." It also **reframes D1**: ecoconception is no longer framed as the silent universal default ("every instance is an eco-aware instance") but as a **first-class, available, opt-in posture**; the win-win engineering defaults that reduce footprint _and_ improve speed (modern image codecs, page cache, lazy-loaded islands, the ESLint rule set) remain native. **D2, D4, D5, D6, and D7 stand unchanged** — eco stays operator-controlled via env vars (not schema), aligned to RGESN 2024 / W3C WSG, ESLint-enforced, free, and greenwashing-free. The body below is retained as the historical record of the platform-property framing; see ADR 023 for the current contract and the code-default-flip follow-up.

---

## Context

Sovrium's mission is digital sovereignty (see [VISION.md](../../vision/VISION.md)). Environmental footprint is the implicit twin of sovereignty: a self-hosted platform that depletes shared infrastructure is not truly under operator control.

Yet none of the 21 prior pattern docs, 12 prior ADRs, 7 sub-agents, or 16 ESLint configs claimed the eco surface. Several existing decisions already serve frugality (Bun binary, AIO Docker SQLite default, SSR + islands, programmatic CSS compiler, configuration-driven schema, local-first AI option) but without explicit framing they erode under future pressure. This ADR locks ecoconception as a **platform property**, not a feature.

The full inventory + tier-2/tier-3 roadmap + env-var contract lives in the companion pattern doc: [docs/architecture/patterns/ecoconception.md](../patterns/ecoconception.md). This ADR records only the binding decisions and their consequences.

---

## Decisions

### D1: Eco is a platform property, not a feature

Ecoconception is woven into the platform's defaults (frugal-by-default), enforcement (ESLint config), and operator contract (env vars). It is **not** a feature schema-authors enable per app, nor a paid tier, nor a checkbox in the admin UI. Every Sovrium instance is an eco-aware instance.

### D2: Operator-controlled via env vars, not schema

The 7-row env-var contract (see pattern doc) lives in environment variables, mirroring `DATABASE_URL`, `STORAGE_PROVIDER`, `AI_PROVIDER`. There is no `app.eco.*` schema namespace. This follows the project rule recorded in CLAUDE.md memory: **infrastructure → env vars; app/business intent → schema**.

Rationale: schema authors should not be able to silently disable frugality for end-users of their app. Eco posture is an operator/platform concern, not an app-design concern.

### D3: Frugal-by-default

> **Superseded by [ADR 023](./023-performance-first-default-ecoconception-opt-in.md).** Inverted to **experience-first by default; opt _in_ to frugality**. The defaults listed below are retained as the historical record; ADR 023 D2 governs the current direction (and ADR 023's follow-up flips the matching code defaults).

Every operator-facing eco toggle defaults to the eco-aligned setting:

- `ECO_MODE=on`
- `ECO_IMAGE_FORMAT=avif`
- `ECO_LOW_DATA_DEFAULT=respect-client`
- `ECO_AI_PROVIDER_PRECEDENCE=local-first`
- `ECO_INDEX_HEADER=on`
- `ECO_RETENTION_PURGE_DAYS=365`
- `ECO_PAGE_WEIGHT_BUDGET_KB=500`

Operators opt _out_ by overriding. This is the same pattern as `DATABASE_URL` defaulting to SQLite and `AI_PROVIDER` defaulting to local Ollama.

> **Superseded in part.** The opt-out direction was reversed by [ADR 023 D2](023-performance-first-default-ecoconception-opt-in.md) (2026-06-26): defaults are experience-first and operators opt _in_ to frugality. Separately, the 7-var contract above no longer matches the binary — `ECO_RETENTION_PURGE_DAYS` was deleted (no purge job ever existed), `ECO_PAGE_WEIGHT_BUDGET_KB` was deleted (it never had a parser at all; it was a reserved contract that read as shipped), and `ECO_IMAGE_FORMAT` was deleted as a _variable_ because every other setting made the instance strictly worse. _(**Value corrected 2026-08-25.** This note previously said the variable was deleted "while keeping its *value* — AVIF is now hardcoded". That was wrong: the hardcoded runtime default is **`webp`**. `Bun.Image`'s `bun` backend — the default on Linux, and therefore in both the distributed binary and the container — ships no AV1 encoder and answers AVIF with `ERR_IMAGE_FORMAT_UNSUPPORTED`, so AVIF was never a reachable runtime output in production. Committed static screenshots under `apps/*` remain AVIF and remain enforced; the distinction is **encode vs decode**. See ADR 023 D3 and `CLAUDE.md` standing rule R1.)_ `ECO_MODE=on` is also stale spelling — the `on`/`off`/`auto` aliases were removed in favour of `strict`/`balanced`/`lenient`. The live contract, with a per-var enforcement site, lives in [`docs/architecture/patterns/ecoconception.md`](../patterns/ecoconception.md). This decision text is left intact as the historical record.

### D4: RGESN 2024 + W3C WSG as reference frameworks

Sovrium aligns to two reference frameworks:

- **[RGESN 2024](https://ecoresponsable.numerique.gouv.fr/)** — French government's _Référentiel général d'écoconception de services numériques_, 78 binding criteria covering hosting, frontend, backend, content, and lifecycle.
- **[W3C Web Sustainability Guidelines](https://www.w3.org/TR/web-sustainability-guidelines/)** — first international consensus framework.

Each ESLint rule and pattern decision cites the criterion it serves. Future eco claims must cite measurable RGESN/WSG criteria, not marketing language.

### D5: ESLint enforcement via dedicated modular config

Ecoconception ships `eslint/ecoconception.config.ts` as a standalone modular config, matching the existing pattern of the other 16 modular configs. Rules ship as `'warn'` for v1 (avoids a multi-hundred-line cleanup diff) and are promoted to `'error'` in dedicated cleanup PRs after the first sweep.

The first change ships **two new dev deps** (`eslint-plugin-sonarjs`, `eslint-plugin-react-perf`). A third candidate, `@ecocode/eslint-plugin`, was evaluated and **deferred** because v1.5.0 calls the deprecated `context.getScope()` API removed in ESLint v9 and crashes on flat-config. Re-evaluate when v2 ships.

### D6: No paid eco tier, no eco badges without measurement

All eco features are free in self-hosted mode (consistent with the broader Sovrium licensing posture: "no `.ee.` files, no license keys"). Greenwashing is explicitly forbidden: an "Eco Mode On" badge may not be rendered unless the runtime has emitted a measurable footprint number (e.g., `X-Eco-Index` header computed from actual transfer size). This forecloses the failure mode where eco becomes a marketing surface decoupled from real impact.

### D7: User-story domain `ECOCONCEPTION` slots under "As a Business Admin"

The user-story spec domain `ECOCONCEPTION` lives at `docs/user-stories/as-business-admin/ecoconception/` and feeds the `ECOCONCEPTION` row in `FEATURES.md`. Initial stories: `US-ECOCONCEPTION-FOOTPRINT-TELEMETRY`, `US-ECOCONCEPTION-LOW-DATA-MODE`.

---

## Alternatives Rejected

### Schema-driven eco config (e.g., `app.eco.lowDataMode = true`)

**Rejected per D2.** Putting eco posture in the app schema would let a schema author silently disable frugality for end-users of their app. Eco is an operator-controlled platform concern, not an app-design choice. The env-var contract enforces this separation.

### Paid "Pro Eco" tier

**Rejected per D6.** Sovrium's licensing model has no Enterprise Edition (no `.ee.` files, no license keys). Eco features must remain free in self-hosted mode to align with the broader sovereignty thesis: organisations who own their data should not pay extra to own its environmental cost.

### Defer ESLint enforcement

**Rejected.** Documentation without enforcement erodes. Shipping `eslint-plugin-sonarjs` + `eslint-plugin-react-perf` rules as `'warn'` in the first change establishes the enforcement surface immediately; rule promotion to `'error'` follows as cleanup PRs land.

---

## Consequences

### Positive

1. **Frugal defaults are the contract.** Operators have to actively opt out of eco posture. Future contributors cannot accidentally regress because the env-var contract is documented and the lint rules fire on the relevant patterns.
2. **Two env vars instead of seven schema fields.** Operators learn `ECO_*` once, not 7 schema fields per app.
3. **No greenwashing surface.** D6 forecloses the failure mode where eco becomes a marketing badge without measurement.
4. **Existing wins are claimed.** Bun binary, SQLite default, islands, programmatic CSS, local-first AI now have an explicit eco frame and do not erode under feature pressure.
5. **Lint catches drift in CI.** New `react-perf` rules, sonarjs perf rules, and the per-island `max-lines` cap fire automatically on PRs.

### Negative / Risks

1. **Frugal defaults may surprise operators.** An operator who self-hosts and expects "default = no extra processing" will find images transcoded to AVIF and the `X-Eco-Index` header emitted. Mitigation: documented in pattern doc + `.env.example` + CLAUDE.md standing rule.
2. **Lighthouse CI gate becomes a future budget item.** `ECO_PAGE_WEIGHT_BUDGET_KB` is documented as a contract but not enforced until a follow-up PR wires it. Risk: contract drifts from reality. Mitigation: pattern doc explicitly marks each env-var row as "documented contract; runtime impl deferred."
3. **`@ecocode/eslint-plugin` is unavailable.** Three RGESN-aligned rules (DOM access patterns, geolocation accuracy) are deferred. Mitigation: existing `eslint-plugin-unicorn` rules (`prefer-set-has`, modern DOM APIs) cover overlapping ground.
4. **Eco posture and AI provider routing are not yet wired together.** `ECO_AI_PROVIDER_PRECEDENCE` is documented but the AI access validation in `src/domain/models/app/auth/ai-access-validation.ts` only handles schema-level access (manual-trigger, whitelist consistency, reserved prefixes) — not provider routing. Mitigation: pattern doc and standing rule R3 in CLAUDE.md flag this gap explicitly so future AI implementation PRs route through the resolver.

### Reversal cost

Most decisions are reversible at low cost:

- **D3** (defaults): single env-var change.
- **D5** (ESLint plugin set): swap plugins as the ecosystem matures.
- **D7** (user-story domain location): single directory rename.

One decision is expensive to reverse:

- **D2** (env vars vs schema): retrofitting `app.eco.*` schema fields after operators have built their env-var pipelines around `ECO_*` would be a coordinated operator-facing migration. Lock this early.

---

## Verification

Each subsequent eco-related PR MUST demonstrate compliance:

1. **Tier-2 implementation PRs** (e.g., wire `ECO_INDEX_HEADER` into Hono response middleware): the PR description names the env-var contract row(s) it fulfils and links back to the pattern doc.
2. **User stories under `ECOCONCEPTION` domain**: ACs reference `ECO_*` env vars, not schema fields. No `app.eco.*` AC.
3. **ESLint rule promotions**: when a rule is promoted from `'warn'` to `'error'`, the cleanup PR demonstrates zero remaining violations across the codebase.
4. **Greenwashing check**: any UI surface that displays an eco grade or badge MUST cite the measurement source (e.g., `X-Eco-Index` value, Lighthouse score). PR review rejects unsupported badges per D6.

---

## References

- [Ecoconception Pattern](../patterns/ecoconception.md) — full inventory, tier 2/3 roadmap, env-var contract details, anti-patterns, and references.
- [RGESN 2024 référentiel](https://ecoresponsable.numerique.gouv.fr/publications/referentiel-general-ecoconception/) — 78 binding criteria.
- [W3C Web Sustainability Guidelines](https://www.w3.org/TR/web-sustainability-guidelines/) — international consensus framework.
- [CLAUDE.md memory rule — infra → env vars; app → schema](../../../CLAUDE.md) — recorded precedent that drove D2.
