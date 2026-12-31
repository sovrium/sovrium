# Ecoconception Pattern

## Overview

Sovrium is **performance- and comfort-first by default**; ecoconception is a **first-class, opt-in posture** the operator switches on — free, never a paid tier, never a greenwashed badge. This pattern documents how the platform aligns with the [RGESN 2024 référentiel](https://ecoresponsable.numerique.gouv.fr/) (78 criteria covering hosting, frontend, backend, content, and lifecycle) and the [W3C Web Sustainability Guidelines](https://www.w3.org/TR/web-sustainability-guidelines/) when that posture is enabled, and how the existing architecture already serves footprint reduction through choices that also improve speed and quality.

> **Default direction inverted by [ADR 023](../decisions/023-performance-first-default-ecoconception-opt-in.md) (2026-06-26).** ADR 013's "frugal-by-default / operators opt _out_, never in" (D3) is **superseded**: the experience-affecting frugality levers now default to the experience-first setting and operators **opt _in_** to frugality. Choices that cut footprint _and_ improve speed/quality (modern-codec transcoding, static-page cache, lazy-loaded islands, the ESLint rule set) stay native — they are good engineering, not a frugality toggle. This doc is reconciled to that contract; the matching `ECO_*` code-default flip is a named follow-up in ADR 023 (until it lands, the env-var table below quotes the **current code defaults**).

**Key Characteristics**:

- **Experience-first by default; frugality is opt-in**: the `ECO_*` levers that trade experience for footprint default to the experience-first setting. Operators opt _in_ to frugality. Win-win choices that are _both_ smaller and faster stay native (not a toggle). See ADR 023.
- **Operator-controlled, not schema-controlled**: eco posture lives in environment variables (distinct from the local-first sovereignty defaults `DATABASE_URL`, `STORAGE_PROVIDER`, `AI_PROVIDER`). It is not part of the app schema. See ADR 013 D2 (stands).
- **Measurable, not aspirational**: the posture commits to a documented `X-Eco-Index` response header, graded from response bytes; eco badges without measurement are explicitly forbidden (ADR 013 D6, stands). There is **no** Lighthouse-budget gate and no page-weight budget — both were claimed here for two release cycles without ever being implemented, which is the exact failure D6 exists to prevent.
- **Twin of digital sovereignty**: digital sovereignty comes first (being able to do the work at all); minimising environmental cost is the twin you can claim on top of it because the platform is self-hostable.

**Related**:

- [ADR 023 — Performance-First by Default; Ecoconception is Opt-In](../decisions/023-performance-first-default-ecoconception-opt-in.md) — **current contract** (supersedes ADR 013 D3, reframes D1).
- [ADR 013 — Ecoconception as Platform Property](../decisions/013-ecoconception-as-platform-property.md) — original binding decisions D1–D7 (D3 superseded + D1 reframed by ADR 023; D2, D4, D5, D6, D7 stand).
- [ADR 008 — Console Logging Policy](../decisions/008-console-logging-policy.md) — `no-console` rule cited in the eco config.
- [ADR 010 — Testing Trophy Strategy](../decisions/010-testing-trophy-strategy.md) — fewer redundant tests = less CI energy.
- [Islands Architecture](./islands-architecture.md) — code splitting that ecoconception leans on.
- [Theming Architecture](./theming-architecture.md) — programmatic CSS compiler that avoids a static stylesheet bloat.

---

## Why This Pattern Exists

Sovrium's mission ([VISION.md](../../vision/VISION.md)) is digital sovereignty: organisations own their data, tools, and future. Environmental cost is the implicit twin of that sovereignty — a tool you cannot run without depleting the planet's shared infrastructure is not truly yours either.

Concretely, two gaps motivated this pattern:

1. **Latent alignment**: Sovrium already shipped several decisions that serve ecoconception (Bun binary, AIO Docker with SQLite default, SSR + islands, programmatic CSS compiler, configuration-driven schema, local-first AI option) but none of the 21 prior pattern docs, 12 prior ADRs, or 16 ESLint configs claimed the eco surface explicitly. Without explicit framing, those wins erode under future pressure to "just add the SaaS analytics tag."
2. **Absent guardrails**: the codebase had no eco-specific lint rules, no documented response budget, no operator contract describing how to dial frugality up or down. Future contributors had no anchor to consult.

This pattern is the anchor.

---

## Tier 1 — Already Aligned (Inventory)

The following decisions, made before this pattern was written, materially serve ecoconception. They are described in their own pattern docs; the eco column simply claims what was already paid for.

> **This table names footprint benefits, and no RGESN criterion numbers.** A footprint benefit is a
> claim this repo can defend from its own source; a criterion number is a claim about someone
> else's document, and needs the référentiel open in front of you. The mapping belongs to an RGESN
> parity audit, which reads each criterion before citing it.

| Sovrium decision                                                          | Footprint benefit                                                                                            | Where documented                                                                                               |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Bun binary distribution (single static binary, no Node runtime)           | Fewer dependencies resolved and less CPU burned at boot                                                      | `docs/infrastructure/runtime/bun.md`                                                                           |
| AIO Docker with SQLite + local-storage defaults                           | Single container; no managed cloud DB required                                                               | Docker AIO docs                                                                                                |
| SSR + islands architecture (heavy editors lazy-loaded via `React.lazy()`) | Only the active island ships — **RGESN 4.5 (2024)**, which asks that components load only when actually used | `docs/architecture/patterns/islands-architecture.md`                                                           |
| Programmatic CSS compiler (no static megabyte CSS files)                  | Compiled per-theme on demand, in-memory cache                                                                | `docs/architecture/patterns/theming-architecture.md`, `docs/architecture/patterns/css-compilation-strategy.md` |
| Configuration-driven schema (no code generation, runtime interpretation)  | No per-tenant build pipeline to run or store                                                                 | `docs/architecture/patterns/config-driven-schema-generation.md`                                                |
| Soft-delete by default                                                    | Deleted rows stay recoverable and countable rather than silently re-created                                  | `docs/architecture/patterns/soft-delete-by-default.md`                                                         |
| Local-first AI option (Ollama, Qwen3 8B)                                  | Local inference avoids cross-Atlantic round-trips                                                            | AI service docs                                                                                                |
| Effect Schema + functional purity enforcement                             | Pure functions are easier to optimise and dead-code eliminate                                                | `docs/infrastructure/quality/eslint.md`                                                                        |
| Testing Trophy strategy (ADR 010)                                         | Fewer redundant unit tests, so less CI energy                                                                | `docs/architecture/decisions/010-testing-trophy-strategy.md`                                                   |

**Tier 1 verdict**: the foundation is sound. The first change makes it visible, lockable, and measurable; it rewrites nothing.

### The référentiel, as actually published

Verified 2026-08-13 against the primary sources, because every number in this file that had not been
checked turned out to be wrong.

| Fact                | Value                                                                                                                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Cite as             | **RGESN version 2024 (« version 2 »)**, Arcep/Arcom, published 17 May 2024, page last updated 28 May 2024                                                                                        |
| Criteria            | **78** — stated in the PDF (§Format, and 30 + 28 + 20 across the priority tiers) and confirmed by parsing the official ODS                                                                       |
| Families            | **9**: Stratégie (10) · Spécifications (10) · Architecture (7) · Expérience et interface utilisateur UX/UI (15) · Contenus (8) · Frontend (7) · Backend (4) · Hébergement (10) · Algorithmie (7) |
| Machine-readable    | `https://ecoresponsable.numerique.gouv.fr/docs/2024/rgesn-mai2024/rgesn_2024_outil_declaration_ecoconception.ods` — a standard ODS zip, parseable, and the only reliable denominator             |
| Numbering stability | **None. Always pin the version.** 2022 → 2024 went 79 → 78 criteria and 8 → 9 families with in-family removals and merges, and no official concordance table exists                              |

The `total: 78` denominator the admin overview reported was therefore **correct**. What was invented
was the numerator: ten evaluators, three of which were hardcoded `true`.

Beware second-hand counts. Secondary sources state 79 (the 2022 edition, still repeated by tooling
built on it), 91, and 90 — and a summariser reading the publication page produced "90 criteria
across 9 thematic sections", a figure appearing nowhere in the source. Only the PDF and the ODS
count.

---

## Tier 2 — Quick Wins (Documented Contract)

Five items moved into the documented contract in this PR. Each is **a contract, not a runtime implementation**: the env var is reserved, the rule is enforced where applicable, and the wiring lands in a future Tier-2 implementation PR with a back-pointer to the contract row it fulfils.

| Win                                                   | Status                                               | Where                                                   |
| ----------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------- |
| Env-var contract (8 vars, experience-first default)   | **Implemented** — every var has an enforcement point | This doc + ADR 023 + `CLAUDE.md`                        |
| Static page-output cache (`ECO_PAGE_CACHE`)           | **Implemented**                                      | `src/infrastructure/server/cache/page-cache-service.ts` |
| ESLint enforcement (`eslint/ecoconception.config.ts`) | **Active**                                           | `eslint/ecoconception.config.ts`                        |
| WebP default for image fields                         | **Implemented** — hardcoded, not configurable        | `storage/image-transform-live.ts`                       |
| Lazy-load audit checklist for heavy editors           | Standing rule R2 in `CLAUDE.md`                      | `CLAUDE.md`                                             |
| `bun run quality --eco` flag                          | Planned; not yet wired                               | TBD follow-up                                           |

### Env var contract

Experience-first by default; operators **opt _in_** to frugality by overriding. Eco posture lives in env vars, never in the app schema (ADR 013 D2).

The **Class** column records each lever's status under [ADR 023](../decisions/023-performance-first-default-ecoconception-opt-in.md): a _win-win engineering default_ stays native; a _frugality lever_ trades experience for footprint and is opt-in; a _sovereignty default_ is a digital-sovereignty conviction (not an eco lever).

> **Every row below has an enforcement point.** The **Default** column quotes the **current code default** (`src/domain/models/process-env/eco/`), and the **Enforced at** column names the file that reads it. That column is the entry criterion: a var that is only parsed and echoed back through the admin overview is not a lever, and four such vars were deleted rather than documented — `ECO_AI_MAX_CARBON_CLASS` (no carbon table, no routing filter), `ECO_RETENTION_PURGE_DAYS` (no purge job), the comma-separated list form of `ECO_AI_PROVIDER_PRECEDENCE` (the keyword surface is the real lever), and `ECO_PAGE_WEIGHT_BUDGET_KB` (never had a parser at all — it was a reserved contract carried for two release cycles). The `ECO_MODE` → experience-first and `ECO_INDEX_HEADER` → off code-default flips remain named ADR 023 follow-ups.
>
> **A second entry criterion, applied to `ECO_IMAGE_FORMAT`:** enforcement alone is not enough — a lever also has to have a setting worth choosing. `ECO_IMAGE_FORMAT` was genuinely read by `storage/image-transform-live.ts`, but every value other than the default made the instance strictly worse, so the knob existed only to degrade it. The deletion stands, and a per-action codec is expressed via the `file.transformImage` `outputFormat` argument rather than per instance.
>
> **Correction (2026-08-25) — the hardcoded runtime default is `webp`, not `avif`.** The original wording here justified the deletion with "every value other than the `avif` default made the instance worse", which assumed AVIF was encodable at runtime. It is not. `Bun.Image.backend` resolves to `system` on macOS/Windows but to **`bun` on Linux**, and the `bun` backend ships no AV1 encoder — measured with a `bun build --compile --target=bun-linux-x64` probe run inside the `Dockerfile`'s own `debian:bookworm-slim` base, which encoded PNG/JPEG/WebP and returned `ERR_IMAGE_FORMAT_UNSUPPORTED` for AVIF. Since Linux is where the distributed binary and the container both run, AVIF was never a reachable runtime output in production. `storage/image-transform-live.ts` now hardcodes `webp`: it encodes on both backends, is ~25-30% smaller than JPEG at equal quality, preserves alpha, and is decoded by every browser shipped since 2020 — so the win-win framing survives the codec change intact.
>
> **This does not touch committed static assets.** The console's and the templates' images remain **AVIF** and remain enforced by `scripts/drift/check-image-format-drift.ts` (`REQUIRED_RASTER_EXTENSION = '.avif'`). The distinction is **encode vs decode**: browsers decode AVIF perfectly well, and those files are encoded once at authoring time by tooling that has an AV1 encoder — only the _runtime encoder_ inside the shipped binary is missing. See standing rule R1 in `CLAUDE.md`.

| Env var                      | Current default | Options                                    | Class                                  | Enforced at                                           | Purpose                                                                                                                           |
| ---------------------------- | --------------- | ------------------------------------------ | -------------------------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `ECO_MODE`                   | `balanced`      | `strict \| balanced \| lenient`            | frugality master — **flips** (ADR-023) | `eco-low-data-default.ts`                             | Master eco posture. `strict` forces the low-data default on when no explicit value is set. Flips to experience-first per ADR 023. |
| `ECO_LOW_DATA_DEFAULT`       | `off`           | `on \| off \| respect-client`              | frugality lever — already opt-in       | `server/middleware/low-data-mode.ts`                  | End-user low-data-mode posture. Defaults `off` (full variant); operators opt in.                                                  |
| `ECO_AI_PROVIDER_PRECEDENCE` | `local-first`   | `local-first \| cloud-first \| local-only` | sovereignty default — stays            | `ai/ai-service-live.ts`, `validate-eco-ai-routing.ts` | Routing precedence for AI calls. A sovereignty conviction (keep inference local), not a frugality lever. Keyword surface only.    |
| `ECO_INDEX_HEADER`           | `on`            | `on \| off`                                | eco-measurement surface — **flips**    | `server/middleware/eco-index-header.ts`               | Emit `X-Eco-Index`, graded from response `Content-Length`. Becomes opt-in per ADR 023 follow-up.                                  |
| `ECO_PAGE_CACHE`             | `on`            | `on \| off`                                | win-win perf default — stays           | `server/route-setup/page-cache-decision.ts`           | In-memory cache of request-invariant page HTML. Skips `renderToString` on hits — faster _and_ frugal.                             |
| `ECO_PAGE_CACHE_MAX_MB`      | `64`            | integer                                    | win-win perf default — stays           | `server/cache/page-cache-service.ts`                  | Byte budget for the rendered-page cache; oversized entries are refused and the newest entries within budget are kept.             |
| `ECO_DESIGN_LAYER`           | `on`            | `on \| off`                                | frugality lever — opt-in               | `css/compiler.ts`                                     | `off` drops the design-token layer from the compiled stylesheet.                                                                  |
| `ECO_FORM_ANALYTICS`         | `on`            | `on \| off`                                | frugality lever — opt-in               | `infrastructure/process/env.ts`                       | `off` stops recording form analytics events.                                                                                      |

**Sovereignty vs. eco (distinct contracts)**: `DATABASE_URL` defaults to SQLite, `STORAGE_PROVIDER` auto-selects `bytea`, `AI_PROVIDER` defaults to local Ollama, and `ECO_AI_PROVIDER_PRECEDENCE` defaults to `local-first`. These are **digital-sovereignty** defaults — kept on by default in their own right — that happen to also reduce footprint. They are **not** the ecoconception frugality levers, which now default experience-first and are opt-in (see CLAUDE.md memory rule: infra → env vars; app → schema).

---

## Tier 3 — Roadmap

These items are **not** built. They are listed so future contributors understand where the env-var contract leads.

- **Admin Footprint console**: measured per-instance consumption — response grades, per-table and bucket storage, cache and process counters — plus the surviving `ECO_*` levers and their effective values. Spec: `US-ECOCONCEPTION-FOOTPRINT-TELEMETRY`. Deliberately **not** an RGESN score tile: an RGESN result is a product-level fact identical on every install, so it belongs in published documentation rather than a per-instance telemetry surface. The AI carbon-class panel is dropped outright — nothing ever incremented it.
- **Operator-controlled low-data mode**: client-hint-aware low-data variant respecting `Save-Data` and `prefers-reduced-data`. Spec: `US-ECOCONCEPTION-LOW-DATA-MODE`.
- **End-user data export & purge**: GDPR-twin operations (export everything I own, delete everything I own) are also frugality wins (less stored data = less hosting cost).
- **Energy-aware automation scheduler**: align cron-triggered automations with off-peak grid hours (uses regional carbon-intensity data).
- **Lighthouse + EcoIndex CI gate**: assert a per-page transfer budget on PRs. If this lands, the budget arrives as a CI threshold, not as an env var — the previous `ECO_PAGE_WEIGHT_BUDGET_KB` "reserved contract" was deleted precisely because a documented var with no resolver reads as shipped.
- **`bun run quality --eco` flag**: a focused subset (lint with eco rules + bundle-weight check + Lighthouse run on key pages).

**Explicitly rejected**: `app.eco.*` schema fields. Eco posture is operator-controlled; schema authors should not be able to override the operator's eco posture for users of their app. See ADR 013 D2 (stands).

---

## ESLint Enforcement

Active via `eslint/ecoconception.config.ts`. All rules ship as `'warn'` for v1 to avoid a multi-hundred-line cleanup diff on pre-existing code; promotion to `'error'` follows in dedicated cleanup PRs once the first sweep is reviewed.

| Rule                                                           | Plugin                                                                                 | Rationale                                                                                                                                                                                                                                                                             |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sonarjs/no-unused-collection`                                 | `eslint-plugin-sonarjs`                                                                | Wasted heap allocation.                                                                                                                                                                                                                                                               |
| `sonarjs/no-element-overwrite`                                 | `eslint-plugin-sonarjs`                                                                | Dead writes = wasted compute.                                                                                                                                                                                                                                                         |
| `sonarjs/no-collapsible-if`                                    | `eslint-plugin-sonarjs`                                                                | Smaller minified output.                                                                                                                                                                                                                                                              |
| `sonarjs/no-redundant-jump`                                    | `eslint-plugin-sonarjs`                                                                | Dead control-flow → smaller bundles.                                                                                                                                                                                                                                                  |
| `sonarjs/cognitive-complexity` (override: 15)                  | `eslint-plugin-sonarjs`                                                                | Complex code resists optimisation → bigger output.                                                                                                                                                                                                                                    |
| `react-perf/jsx-no-new-object-as-prop`                         | `eslint-plugin-react-perf` _(presentation, not SSR `render/`)_                         | Inline objects break memoisation → unnecessary re-renders → wasted CPU.                                                                                                                                                                                                               |
| `react-perf/jsx-no-new-array-as-prop`                          | `eslint-plugin-react-perf` _(presentation, not SSR `render/`)_                         | Same — inline arrays break memoisation.                                                                                                                                                                                                                                               |
| `react-perf/jsx-no-new-function-as-prop`                       | `eslint-plugin-react-perf` _(`design/` only — off in SSR `render/` and in `islands/`)_ | Same — inline closures break memoisation. Off in islands since 2026-10-07: an inline event handler is the idiomatic React shape there, the rule was disabled at 57 sites across 56 island files, and a genuinely hot memoised child is protected with `useCallback` at its call site. |
| `no-console` (allow `warn`/`error`)                            | core                                                                                   | Removes prod log noise → smaller payloads (cites ADR 008).                                                                                                                                                                                                                            |
| `max-lines` 250 for `src/presentation/islands/**/*-island.tsx` | core                                                                                   | Caps per-island JS bundle weight (editor-time preview in code lines; `File Size Ceilings` enforces it in physical lines).                                                                                                                                                             |
| `prefer-const`                                                 | core                                                                                   | Constant folding → smaller minified output.                                                                                                                                                                                                                                           |

**Existing rules already serving eco** (configured in `eslint/unicorn.config.ts`, not duplicated here):

- `unicorn/prefer-set-has` — O(1) lookup vs O(n).
- `unicorn/prefer-array-flat`, `unicorn/prefer-array-flat-map` — fewer intermediate allocations.
- `unicorn/prefer-string-starts-ends-with`, `unicorn/prefer-string-trim-start-end` — modern, smaller-bundle string APIs.

### Deferred — `@ecocode/eslint-plugin`

The Green Code Initiative ships [`@ecocode/eslint-plugin`](https://github.com/green-code-initiative/ecoCode-javascript) (v1.5.0 at evaluation time) with three rules directly relevant to Sovrium: `no-multiple-style-changes`, `no-multiple-access-dom-element`, `avoid-high-accuracy-geolocation`.

**Status**: rejected for v1. The plugin's rules call the deprecated `context.getScope()` API removed in ESLint v9 and crash with `TypeError: context.getScope is not a function` when loaded into Sovrium's flat config. Re-evaluate when `@ecocode/eslint-plugin >= 2.0` ships with ESLint v9 compatibility. Tracked as a Tier-2 follow-up.

---

## Anti-patterns

- **Greenwashing badges**: rendering an "Eco Mode On" badge when the runtime has not actually emitted a measurable footprint number. ADR 013 D6 forbids this.
- **Paternalistic feature blocking**: refusing to render a chart or rich-text editor because the operator opted into a frugal posture (e.g. `ECO_MODE=strict` or low-data mode). Eco posture should _down-shift gracefully_ (lower-resolution image, simpler chart) and never silently break a user's workflow.
- **Paid eco tier**: shipping eco features only when a "Pro Eco" license key is present. ADR 013 D6 forbids this. All eco posture is free in self-hosted mode.
- **Schema-level eco config**: adding `app.eco.lowDataMode = true` to the app schema. Eco is operator-controlled; schema authors must not be able to override the operator's eco posture for end-users of their app. Use env vars (ADR 013 D2).
- **Hardcoded cloud AI calls**: bypassing `ECO_AI_PROVIDER_PRECEDENCE` and calling Anthropic / OpenAI directly. Always route through the provider precedence resolver (per CLAUDE.md standing rule R3).

---

## Verification Surface

The enforcement is verified by the following:

- `bun run lint` succeeds with the new ecoconception config loaded. Warnings on existing code are expected (rules are `'warn'`, not `'error'`).
- `bun pm ls | grep -E "sonarjs|react-perf"` shows the two new dev deps installed.
- `grep -c "ecoconception" eslint.config.ts` confirms the config is wired in.

**Deferred** (post-PR-#1):

- **Lighthouse CI gate** on the dev preview, asserting page weight against a threshold held in the CI config.
- **EcoIndex assertion** on `/admin` and key public pages.
- **`X-Eco-Index` E2E spec** asserting the header is emitted when `ECO_INDEX_HEADER=on`.

These verification surfaces require the runtime implementation of the env-var contract and are tracked as Tier-2 follow-ups.

---

## References

- [RGESN 2024 référentiel (Référentiel général d'écoconception de services numériques)](https://ecoresponsable.numerique.gouv.fr/publications/referentiel-general-ecoconception/) — 78 binding criteria for digital service ecoconception (French government framework).
- [W3C Web Sustainability Guidelines (WSG)](https://www.w3.org/TR/web-sustainability-guidelines/) — first international consensus framework for web sustainability.
- [EcoIndex methodology](https://www.ecoindex.fr/comment-ca-marche/) — measurement methodology behind the `X-Eco-Index` grade.
- [Sustainable Web Design](https://sustainablewebdesign.org/) — broader framing for the sustainable-web movement.
- [Green Code Initiative — ecoCode JavaScript](https://github.com/green-code-initiative/ecoCode-javascript) — source of the deferred `@ecocode/eslint-plugin` rules.
