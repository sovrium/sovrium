# ADR 023: Performance-First by Default; Ecoconception is Opt-In

**Status**: Accepted
**Date**: 2026-06-26
**Decision Makers**: Founder
**Supersedes**: [ADR 013: Ecoconception as Platform Property](./013-ecoconception-as-platform-property.md) — **D3 ("Frugal-by-default")**, and **reframes D1** ("platform property, not a feature"). ADR 013 D2, D4, D5, D6, D7 stand.
**Cases of**: [ADR 069](./069-schema-declares-business-engine-owns-mechanics.md) — D3 (win-win defaults native, no toggle) and D5 (operator posture in env vars, not schema) are cases of its D2 and D3 (2026-11-24).
**Related**: [Ecoconception Pattern](../patterns/ecoconception.md), [Monetization — Free Self-Host, Paid Hosting & Services (ADR-020)](./020-monetization-free-selfhost-paid-hosting.md), [VISION.md](../../vision/VISION.md)

---

## Context

[ADR 013](./013-ecoconception-as-platform-property.md) (2026-05-09) locked ecoconception as a **platform property** with a **frugal-by-default** operator contract (D3): every `ECO_*` env var shipped the eco-aligned setting and operators opted _out_, never in. Eco was framed as "not a feature" — "every Sovrium instance is an eco-aware instance" (D1).

That framing is **reversed**, for five reasons:

1. **Digital sovereignty is primary; environmental sovereignty comes second.** Where the two compete
   for a default, the first wins. A tool that consumes marginally less energy has a small effect next
   to public policy and well-organised institutions, and claiming otherwise would be dishonest.
2. **Performance and comfort come first by default.** Sovrium is meant to be sober _and_ comfortable
   to use, and when the two conflict the user's experience wins. Giving up a comfort for ecological
   reasons is a choice the operator makes, not one made silently on their behalf.
3. **Frugality is a feature you switch on.** Out of the box Sovrium performs like the tools it
   replaces, which keeps the cost of migrating low; environment variables turn the frugality measures
   up at any time.
4. **Eco stays free and honest.** No paid eco tier, no greenwashing.
5. **Be natively well-engineered, with fewer toggles.** Good engineering that happens to reduce the
   footprint should be the silent native default, not a frugality knob, and the number of
   configuration variables should stay as small as possible.

This ADR records the inversion so it constrains all future ecoconception schema, US, spec, doc, and implementation work. It supersedes ADR 013 D3, reframes D1, and explicitly preserves the rest of ADR 013.

> **Scope guard — sovereignty defaults are NOT inverted.** The local-first defaults `DATABASE_URL`→SQLite, `STORAGE_PROVIDER`→local, `AI_PROVIDER`→local Ollama (and the `ECO_AI_PROVIDER_PRECEDENCE=local-first` routing that pairs with it) are **digital-sovereignty** convictions, not ecoconception frugality levers. They happen to also reduce footprint, but they are kept exactly as-is. Only the **ecoconception frugality levers** flip direction.

---

## Decisions

### D1: Performance- and comfort-first is the default posture

Out of the box, Sovrium optimises for the **best user experience and competitive performance** — on par with incumbents — so that adoption and migration are frictionless. Where a frugality measure would trade experience for footprint, the experience wins by default. The platform gives up a comfort for ecological reasons only when the operator asks for it.

### D2: Ecoconception is opt-**in**, not the silent default (supersedes ADR 013 D3)

The `ECO_*` frugality levers that trade experience or completeness for a smaller footprint default to the **experience-first** setting; operators **opt in** to frugality by overriding the env var. This is the exact inverse of ADR 013 D3 ("operators opt _out_, never in").

Concretely, the levers split into two classes:

- **Genuine frugality-over-experience levers** → default experience-first, opt in to frugality:
  - `ECO_MODE` (master eco posture) — defaults to the non-aggressive / experience-first posture.
  - `ECO_LOW_DATA_DEFAULT` — defaults `off` (full variant always). _(Already experience-first in code.)_
  - `ECO_RETENTION_PURGE_DAYS` — defaults to no automatic purge. _(Already experience-first in code.)_
  - `ECO_INDEX_HEADER` — the `X-Eco-Index` eco-measurement surface is opt-in.
- **Win-win engineering defaults** → stay native, NOT counted as "frugality you opt into" (see D3).

### D3: Win-win engineering defaults remain native (not gated behind a toggle)

Choices that reduce footprint **and** improve speed/quality at the same time are simply good engineering. They remain the native default and are **not** reframed as opt-in frugality, in line with reason 5 of the Context:

- `ECO_IMAGE_FORMAT=avif` — AVIF is ~50% smaller than JPEG / ~20% smaller than WebP at equal quality: smaller payloads = **faster** delivery and less client CPU. Win-win, stays on. _(**Amended.** The win-win **behaviour** stayed; the **variable** did not. Because every value other than `avif` made the instance strictly worse, the knob existed only to degrade it — so D6's minimisation goal applied after all, and `ECO_IMAGE_FORMAT` was deleted in favour of a hardcoded AVIF default in `storage/image-transform-live.ts`. A legacy-browser codec is now expressed per action via the `file.transformImage` `outputFormat` argument.)_ _(**Amended again, 2026-08-25 — the hardcoded default is `webp`, not `avif`.** The reasoning above holds; the codec named in it does not. `Bun.Image.backend` is `system` on macOS/Windows but **`bun` on Linux**, and the `bun` backend has no AV1 encoder: a `--target=bun-linux-x64` compiled probe run in the `Dockerfile`'s own `debian:bookworm-slim` base encoded PNG/JPEG/WebP and returned `ERR_IMAGE_FORMAT_UNSUPPORTED` for AVIF. Linux is where the binary and the container both run, so the "win-win, stays on" verdict was being applied to a format the platform cannot produce. **The verdict itself survives** — WebP is ~25-30% smaller than JPEG at equal quality, preserves alpha, and is decoded by every browser since 2020, so the default is still both smaller and faster with no experience trade. Only the codec changed. Committed static images stay AVIF (browsers *decode* AVIF fine — the gap is the runtime *encoder*), enforced by `scripts/drift/check-image-format-drift.ts`. Standing rule R1 now states this encode/decode split explicitly.)_
- `ECO_PAGE_CACHE=on` — skipping `renderToString` on request-invariant pages makes responses **faster**. Win-win, stays on.
- SSR + islands with `React.lazy()` heavy-editor splitting — smaller bundles AND faster first paint. Stays.
- `ECO_AI_PROVIDER_PRECEDENCE=local-first` — a **sovereignty** default (twin of `AI_PROVIDER=ollama`), not a frugality lever; also avoids cross-Atlantic latency. Stays.
- The `eslint/ecoconception.config.ts` rule set (sonarjs perf/code-smell, react-perf JSX allocation, per-island `max-lines`, `no-console`, `prefer-const`) — these are engineering-quality rules that produce smaller, faster, more optimisable code regardless of eco stance. Stays and remains enforced.

### D4: Ecoconception remains a first-class, available posture — free, measured, no greenwashing (preserves ADR 013 D4 + D6)

Inverting the default does **not** demote or remove ecoconception. It stays a first-class posture the operator switches **on**, fully featured, in self-hosted mode:

- **RGESN 2024** + **W3C Web Sustainability Guidelines** remain the reference frameworks — they are the posture you **opt into**, and every eco claim must still cite measurable criteria (ADR 013 D4 stands).
- **No paid eco tier, no greenwashing** (ADR 013 D6 stands): eco features are free; an eco badge/grade may not be shown without a real measurement source (`X-Eco-Index`, Lighthouse). Integrity and humility are values, not toggles.

### D5: Eco posture stays operator-controlled via env vars, not schema (preserves ADR 013 D2)

Eco remains an operator/platform concern expressed through `ECO_*` environment variables — there is still **no** `app.eco.*` schema namespace. What changed is the **default direction** of those env vars, not their location. ADR 013 D2 stands unchanged.

### D6: Minimise the eco config surface (consolidation goal)

The forward direction is to keep the `ECO_*` surface as small as possible — ideally a single master `ECO_MODE` switch that turns the frugality posture up, with the win-win engineering defaults needing no toggle at all. Lever consolidation is a follow-up goal, not a blocking decision.

---

## How the ADR-013 decisions stand after this ADR

| ADR 013 decision                                         | Status after ADR 023                                                                                                                                                                                                                                               |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **D1** — Eco is a platform property, "not a feature"     | **Reframed.** Eco is now a first-class **available, opt-in posture**, not the silent universal default. The win-win engineering defaults (D3 here) remain native, so "every instance is well-engineered" survives; "every instance is frugal-by-default" does not. |
| **D2** — Operator-controlled via env vars, not schema    | **Stands.** Unchanged — only the default direction flips (see D5 here).                                                                                                                                                                                            |
| **D3** — Frugal-by-default                               | **Superseded** by D2 here. Inverted to experience-first / opt-in frugality.                                                                                                                                                                                        |
| **D4** — RGESN 2024 + W3C WSG reference frameworks       | **Stands.** Now the posture you opt into (see D4 here).                                                                                                                                                                                                            |
| **D5** — ESLint enforcement via dedicated modular config | **Stands.** The rules are engineering-quality and remain enforced (see D3 here).                                                                                                                                                                                   |
| **D6** — No paid eco tier, no badges without measurement | **Stands.**                                                                                                                                                                                                                                                        |
| **D7** — User-story domain `ECOCONCEPTION`               | **Stands.** Location unchanged; stories reframe eco as an opt-in feature rather than a default.                                                                                                                                                                    |

---

## Alternatives Rejected

### Keep frugal-by-default (status quo, ADR 013 D3)

**Rejected.** A frugal-by-default tool risks under-performing incumbents on first impression, raising the cost of adoption and migration — the opposite of the platform's growth thesis. Frugality stays available, but it must not be the silent default.

### Remove ecoconception entirely

**Rejected.** Ecoconception is a genuine, free, measurable posture and a twin of sovereignty: the operator controls what the instance consumes. Removing it would forfeit a real differentiator and contradict the integrity value. Eco is demoted from _default_ to _opt-in_, not deleted.

### Make ecoconception a paid tier or a greenwashing badge

**Rejected**, per ADR 013 D6. Open-core / free; integrity and humility forbid both a paywall and unmeasured badges.

### Flip every `ECO_*` code default in this same pass

**Deferred** to a named implementation follow-up (see below). This ADR ratifies the _direction_; flipping the code defaults touches co-located unit tests and several consumers and is sequenced separately so the docs do not race ahead of the binary. The docs that quote default values keep quoting the **current** code defaults until the flip lands (honesty constraint).

---

## Consequences

### Positive

1. **Lower adoption friction.** The product feels as fast and complete as incumbents on first run; migrants are not asked to accept a frugality tax to try it.
2. **Eco stays honest and free.** No paid tier, no unmeasured badge; the RGESN/WSG posture is a real, opt-in capability.
3. **Fewer surprising defaults.** Operators no longer discover a silent per-instance transcoding format or an `X-Eco-Index` header they did not ask for (a risk ADR 013 itself flagged). _(2026-08-25: the transcode default is `webp` — see the D3 amendment.)_ Win-win defaults remain because they have no experience downside.
4. **Smaller config surface, over time.** D6 pushes toward a single master eco switch instead of seven knobs.

### Negative / Risks

1. **Doc/code divergence window.** Until the code defaults flip (follow-up below), the operator contract is "experience-first by decision" while two code defaults (`ECO_MODE`, `ECO_INDEX_HEADER`) are still eco-aligned. Mitigation: the README/CLAUDE tables keep quoting **current** code defaults and flag the direction prominently; this ADR is the single source of the decision.
2. **Perceived eco backslide.** Inverting a published "frugal-by-default" promise can read as a retreat. Mitigation: D3/D4 keep the win-win frugality native and keep eco a first-class opt-in — the platform is _not_ less eco-capable, only less eco-by-silent-default.
3. **Pattern doc lag.** `docs/architecture/patterns/ecoconception.md` still reads "frugal by default" and quotes default values the code never shipped (`ECO_LOW_DATA_DEFAULT=respect-client`, `ECO_RETENTION_PURGE_DAYS=365` vs. actual `off` / no-purge). Mitigation: named in the follow-up list; reconcile in a dedicated pass.

### Reversal cost

Low. The default direction is a small set of env-resolver constants plus their tests; the win-win defaults and the env-var _mechanism_ are untouched.

---

## Implementation Follow-up (code default flip — not done in this pass)

This ADR is a documentation decision. The matching code flip is sequenced separately. Until it lands, every doc that quotes a default value quotes the **current** code default (option (b) honesty path). The precise follow-ups:

1. **`src/domain/models/process-env/eco/eco-mode.ts`** — flip `DEFAULT_ECO_MODE` from `'balanced'` to the experience-first posture (`'lenient'`); rewrite the "operators opt out, never in" semantics to "operators opt in to frugality." Update `eco-mode.test.ts`.
2. **`src/domain/models/process-env/eco/eco-index-header.ts`** — flip `DEFAULT_ECO_INDEX_HEADER` from `'on'` to `'off'` (the `X-Eco-Index` measurement surface becomes opt-in). Update `eco-index-header.test.ts`. _(Lowest priority — the header has negligible cost; keep on if measurement is judged free.)_
3. **No flip — already correct / win-win (keep as-is):** ~~`eco-image-format.ts` (`avif`)~~ _(deleted — see the D3 amendment; the hardcoded runtime default is `webp`)_, `eco-page-cache.ts` (`on`), `ai-eco-routing.ts` (`local-first`, sovereignty), `eco-low-data-default.ts` (already `off`), ~~`eco-retention-purge-days.ts`~~ _(deleted — no purge job ever existed)_.
4. **Doc-comments** in the env model files above (and `eco-page-cache.ts`) — replace "frugal-by-default / opt out, never in" wording with the opt-in framing and a back-pointer to this ADR.
5. **`eslint/ecoconception.config.ts`** — update the header doc-comment to reference ADR 023 (rules unchanged; they are engineering-quality and stay enforced).
6. **`docs/architecture/patterns/ecoconception.md`** — reconcile the "Frugal by default" characteristics + env-var contract table to this ADR, and correct the two rows whose documented defaults never matched the code (`ECO_LOW_DATA_DEFAULT`, `ECO_RETENTION_PURGE_DAYS`).
7. **`src/cli/commands/env-example-template.ts`** (and the generated `.env.example`) — update `ECO_*` commentary to the opt-in framing.
8. **Eco overview dashboard copy** (`src/application/use-cases/admin/footprint/get-footprint-overview.ts`, `src/domain/models/api/admin/footprint/overview.ts`, `src/application/use-cases/admin/console-read-operations.ts`) — reframe any operator-facing "frugal by default" copy.
9. **Consolidation (D6):** a later pass may collapse the `ECO_*` lever set behind the single `ECO_MODE` master switch.

---

## Verification

1. Any future eco PR that changes a default cites this ADR and updates the README/CLAUDE/pattern-doc tables in the **same** change so docs and code stay in sync.
2. No doc may claim an `ECO_*` default the code does not actually have (honesty constraint). Until follow-up #1/#2 land, tables show the current code defaults with the direction flagged.
3. `ECOCONCEPTION` user stories reframe eco as an opt-in posture; none assert a frugality lever as a silent default.
4. The greenwashing check (ADR 013 D6) still applies: no eco badge/grade without a measurement source.

---

## References

- [ADR 013 — Ecoconception as Platform Property](./013-ecoconception-as-platform-property.md) — D3 superseded, D1 reframed, D2/D4/D5/D6/D7 stand.
- [Ecoconception Pattern](../patterns/ecoconception.md) — to be reconciled (follow-up #6).
- [RGESN 2024 référentiel](https://ecoresponsable.numerique.gouv.fr/publications/referentiel-general-ecoconception/) — opt-in alignment target.
- [W3C Web Sustainability Guidelines](https://www.w3.org/TR/web-sustainability-guidelines/) — opt-in alignment target.
