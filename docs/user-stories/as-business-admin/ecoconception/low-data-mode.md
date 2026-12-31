# Ecoconception — Low-Data Mode

> **Feature Area**: Operations / Sustainability — Operator-controlled lightweight render variant
> **Schema**: _N/A — operator config lives in env vars (`ECO_LOW_DATA_DEFAULT`), not in any AppSchema field. See [ADR 013](../../../architecture/decisions/013-ecoconception-as-platform-property.md) D2._
> **API Routes**: All page renders + admin endpoints respect the low-data variant; `GET /api/admin/footprint/overview` reports current mode.
> **Use Cases**: `src/infrastructure/server/middleware/low-data-mode.ts` (request-time decision + the island budget); `src/presentation/render/page/page-document-assembly.tsx` (variant selection)
> **E2E Specs**: `specs/ecoconception/low-data-mode.spec.ts`
> **Pattern**: [docs/architecture/patterns/ecoconception.md](../../../architecture/patterns/ecoconception.md)

---

## Overview

Low-Data Mode is the operator's lever for serving a deliberately lighter render to end-users — by default to everyone (`ECO_LOW_DATA_DEFAULT=on`), or only to clients who request it via standard signal headers (`ECO_LOW_DATA_DEFAULT=respect-client`), or never (`ECO_LOW_DATA_DEFAULT=off`).

The lighter render is not a degraded experience: it is a different variant that prioritizes content over chrome. Charts, calendars, and rich-text editors are replaced by their data tables. WebP replaces JPEG at 50% quality. Decorative fonts (icon fonts, brand display fonts) are dropped in favor of system stack. The page still functions for its primary task; it just uses dramatically less data.

This addresses three operator concerns:

1. **Slow networks** — end-users on 2G / Edge / saturated mobile see a usable page in <2s instead of a partial render in 8s.
2. **Carbon-conscious settings** — operators with strong sustainability commitments can serve every visitor the lightest version unconditionally.
3. **Cost-conscious deployments** — reducing transferred bytes by 70%+ measurably reduces egress bills on metered cloud storage.

End-users can always opt out per-session via a "Show full version" toggle that sets a session cookie. The toggle is visible in the page footer (low-data mode) so it is discoverable without being intrusive.

**Critical platform properties**:

- **Operator-controlled default**, end-user override per session — env var `ECO_LOW_DATA_DEFAULT` sets the platform default; an opt-out cookie (`sovrium_low_data=off`) overrides it for one session.
- **Standard signals** — when `ECO_LOW_DATA_DEFAULT=respect-client`, the server respects the IETF `Save-Data: on` header and the Media Queries Level 5 `Sec-CH-Prefers-Reduced-Data: reduce` client hint. No proprietary header.
- **Empirical weight ceiling** — the spec holds the low-data render of its seed app under 303,300 **decoded** response-body bytes up to the `load` event, and additionally asserts that render weighs strictly less than the full variant of the same app. The seed is a bare config with no `pages`, so the ceiling bounds the engine's own shell — about 88% of it the compiled stylesheet, compiled fresh for the seed rather than taken from the suite's pre-compiled default, plus the one body-face font file — not an app's content. The DEFAULT render is budgeted separately, in two regimes, by [`ADMIN-ECO-PAGE-WEIGHT-001/002`](default-render-page-weight.md).
- **EcoIndex upgrade** — when the `X-Eco-Index` header is enabled (per US-ECOCONCEPTION-FOOTPRINT-TELEMETRY AC-1), the same page in low-data mode grades at least one letter better than the full variant.

---

## US-ECOCONCEPTION-LOW-DATA-MODE: Operator-controlled low-data variant for end-users

**As a** business admin,
**I want to** enable a Low-Data Mode for my app so end-users on slow networks or carbon-conscious settings receive a lighter version,
**so that** my app remains usable on poor connectivity, my egress costs drop, and my platform footprint shrinks measurably.

### GIVEN — operator boots Sovrium with `ECO_LOW_DATA_DEFAULT` set

Three valid values:

- `on` — every page is served in low-data mode. The "Show full version" toggle is rendered in the footer; clicking it sets `sovrium_low_data=off` cookie for the session.
- `respect-client` — server inspects request headers per request: low-data is served when `Save-Data: on` OR `Sec-CH-Prefers-Reduced-Data: reduce` OR `sovrium_low_data=on` cookie is present. Otherwise full variant.
- `off` (default) — full variant always; the low-data render path is dead code at runtime.

When the operator sets **no** `ECO_LOW_DATA_DEFAULT`, the master posture decides. `resolveEffectiveLowDataDefault(env)` resolves in three rungs:

1. `ECO_LOW_DATA_DEFAULT` set to a recognised value (`on` / `off` / `respect-client`) → that value wins whatever `ECO_MODE` says — `source: "explicit"`.
2. Otherwise `ECO_MODE=strict` → `on` — `source: "eco-mode"`.
3. Otherwise → `off` (the `DEFAULT_ECO_LOW_DATA_DEFAULT`) — `source: "default"`.

An **unrecognised** `ECO_LOW_DATA_DEFAULT` never reaches those rungs: the server refuses to boot, naming the variable, quoting the value it rejected, and listing the three that would have worked (DEC-077). `respect-client` is easy to mistype. Refusing at boot turns a typo into an immediate, legible failure instead of a posture the operator believes is in force. `GET /api/admin/footprint/overview` reports both the resolved value and the rung that produced it (`lowDataMode: { effective, source }`).

### WHEN — end-user requests a page

```
GET /products
Save-Data: on
Sec-CH-Prefers-Reduced-Data: reduce
Cookie: sovrium_low_data=off
```

The server first resolves the effective env value with `resolveEffectiveLowDataDefault(env)` (the three rungs above), then runs `resolveLowDataMode(effectiveEnvValue, requestHeaders, cookies)`:

- `cookie === 'off'` → full variant (explicit user override always wins)
- `cookie === 'on'` → low-data
- env `on` → low-data
- env `respect-client` AND (`Save-Data: on` OR `Sec-CH-Prefers-Reduced-Data: reduce`) → low-data
- env `off` OR no signals → full

### THEN — server renders the low-data variant

The low-data render:

- Skips non-critical islands (`<chart>`, `<calendar>`, `<rich-text-display>` → server-rendered fallbacks: data tables for charts, list view for calendars, sanitized HTML for rich-text).
- Serves images as `image/webp` at 50% quality (`q=50`) via the storage adapter's transform pipeline.
- Omits decorative fonts (icon fonts, brand display fonts). The body text face stays: it is one cached `woff2` file (the Geist sans face), and the mono face is never fetched.
- Drops the non-critical CSS (animations, hover effects, decorative gradients) — only structural + theme color rules remain.
- Renders a footer badge: "Low-data mode active. [Show full version]" — the link toggles the session cookie and reloads.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                                                                                                                                                   | Status |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-ECO-LOW-DATA-MODE-001        | When `ECO_LOW_DATA_DEFAULT=on`, every page response (without an `sovrium_low_data=off` cookie) carries the low-data variant — verified by absence of the chart-island marker in HTML AND presence of the table fallback element                                                                                                                                             | ✅     |
| ADMIN-ECO-LOW-DATA-MODE-002        | When `ECO_LOW_DATA_DEFAULT=respect-client`, the server serves low-data ONLY when the request includes `Save-Data: on` OR `Sec-CH-Prefers-Reduced-Data: reduce` OR `Cookie: sovrium_low_data=on`; otherwise full variant — verified by four combinations in one spec body                                                                                                    | ✅     |
| ADMIN-ECO-LOW-DATA-MODE-003        | Low-data renders skip non-critical islands (chart, calendar, rich-text WYSIWYG), serve images with `Content-Type: image/webp` at quality 50% (verified via `image/webp` MIME and `?q=50` in the storage URL), and omit decorative fonts (no `<link rel="stylesheet">` for icon fonts in the rendered HTML)                                                                  | ✅     |
| ADMIN-ECO-LOW-DATA-MODE-004        | A visible footer badge tells end-users they're in low-data mode; the badge contains a "Show full version" link/button; clicking it sets `Set-Cookie: sovrium_low_data=off; Path=/; Max-Age=...; SameSite=Lax` and reloads the page in the full variant                                                                                                                      | ✅     |
| ADMIN-ECO-LOW-DATA-MODE-005        | The low-data render stays under 303,300 decoded bytes up to the `load` event over the seed app's default home page, its stylesheet compiled fresh for the seed, and weighs strictly less than the full variant of the same app, with the low-data variant proven by its visible footer badge and the measurement floored by a counted stylesheet and a non-trivial document | ✅     |
| ADMIN-ECO-LOW-DATA-MODE-006        | When `ECO_INDEX_HEADER=on`, the same page in low-data mode receives an `X-Eco-Index` grade at least one letter better than the full variant (e.g. full=`C` → low-data=`B` or better) — verified by fetching the same URL twice with and without low-data signals                                                                                                            | ✅     |
| ADMIN-ECO-LOW-DATA-MODE-007        | `ECO_MODE=strict` serves the low-data variant when `ECO_LOW_DATA_DEFAULT` is unset; an explicit `ECO_LOW_DATA_DEFAULT=off` wins over the master posture, and an unrecognised value refuses the boot by name — verified by three boots asserting the rendered variant and the refusal message, not the resolver's return value                                               | ✅     |
| ADMIN-ECO-LOW-DATA-MODE-REGRESSION | Full operator + end-user journey: boot with `ECO_MODE=strict` alone → assert low-data variant → reboot with `ECO_LOW_DATA_DEFAULT=respect-client` and `ECO_INDEX_HEADER=on` → fetch `/` with `Save-Data: on` → assert low-data variant + EcoIndex grade → click "Show full version" → assert full variant + cookie set + EcoIndex grade drops by ≥1 letter                  | ✅     |

### Implementation Notes

- **`ECO_MODE` is the enforcement point, not a label** — `resolveEffectiveLowDataDefault` lives in `src/domain/models/process-env/eco/eco-low-data-default.ts` and the low-data middleware calls it instead of `parseEcoLowDataDefault`.
- **Env-var, not schema** — per [ADR 013](../../../architecture/decisions/013-ecoconception-as-platform-property.md) D2, this is operator infrastructure config and lives in `process.env.ECO_LOW_DATA_DEFAULT`. Do NOT introduce a matching AppSchema field (e.g. an `eco.lowDataMode` namespace under app config). The schema is for app authors; this knob is for operators.
- **Cookie precedence is explicit user override** — `sovrium_low_data=off` cookie ALWAYS wins, even when the operator sets `ECO_LOW_DATA_DEFAULT=on`. This is the user's right to opt out of a forced lightweight experience. The reverse is also true: `sovrium_low_data=on` cookie forces low-data even when env is `off` (rare, but supported for accessibility / battery-saving extensions).
- **Standard signals only** — `Save-Data: on` is RFC 8478 (HTTP Client Hints); `Sec-CH-Prefers-Reduced-Data: reduce` is Media Queries Level 5. No proprietary `X-Sovrium-Low-Data` header. This matches the platform's "no third-party SaaS" stance: rely on web standards, not vendor signals.
- **Island budget is configurable** — the list of islands skipped in low-data mode is `['chart', 'calendar', 'rich-text-display', 'data-table-virtualized']`. This list is a constant in `src/infrastructure/server/middleware/low-data-mode.ts`, not env-configurable, because it represents architectural intent ("which islands have table fallbacks?") rather than operator policy.
- **WebP transform via storage adapter** — the storage service's `getUrl(key, { format: 'webp', quality: 50 })` returns a transformed URL for the local and bytea adapters (server-side transform on first request, cached); the S3 adapter delegates to the bucket's image-transform CDN if configured, else falls back to serving the original.
- **EcoIndex upgrade is a hard regression check** — AC-006 prevents future PRs from accidentally bloating the low-data path. If a developer adds a new island that doesn't honor the budget, the EcoIndex delta shrinks below 1 letter and the spec fails.
- **The threshold is empirical.** The ceiling sits about 2% above the reading it was set on, over the seed config `{ name: 'test-app' }`, which declares no `pages`: the document, the stylesheet compiled fresh for the seed (the core set alone), the body-face font file and the script. The body face is the text face, not a decorative one, so it is not what `ADMIN-ECO-LOW-DATA-MODE-003` drops. Measurement runs through the same `weighPageLoad` helper as the sibling default-render budget (`specs/ecoconception/_page-weight.ts`), so the two ceilings are comparable.

- **What keeps this criterion distinct from `ADMIN-ECO-PAGE-WEIGHT-001`** — the comparison: the same seed weighed in both postures, low-data strictly lighter. It is deliberately relative with no floor on the delta: low-data saving _more_ must never fail the test.

- **Re-baselining is an ADR amendment, not an edit.** If the seed ever gains real pages, images or islands, the number changes and the ceiling must be re-measured and re-dated in the same change — not relaxed silently, and not left describing a fixture it no longer has.

### Implementation References

- **Pattern**: [`docs/architecture/patterns/ecoconception.md`](../../../architecture/patterns/ecoconception.md)
- **Decision**: [`docs/architecture/decisions/013-ecoconception-as-platform-property.md`](../../../architecture/decisions/013-ecoconception-as-platform-property.md)
- **Mode resolver**: `src/infrastructure/server/middleware/low-data-mode.ts`
- **Render pipeline**: `src/presentation/render/page/page-document-assembly.tsx` — accepts the resolved mode, selects island variants
- **Island budget**: `src/infrastructure/server/middleware/low-data-mode.ts` — list of islands skipped + their fallbacks
- **Storage transform**: `src/infrastructure/storage/apply-image-transform.ts` — server-side image transform

---

## Regression Tests

| Spec ID                              | Workflow                                                                                                                                                                                                                                                                                                  | Status |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `ADMIN-ECO-LOW-DATA-MODE-REGRESSION` | Full low-data journey: boot with `ECO_MODE=strict` alone → assert low-data variant → reboot with `ECO_LOW_DATA_DEFAULT=respect-client` + `ECO_INDEX_HEADER=on` → fetch `/` with `Save-Data: on` → assert low-data variant + grade → click "Show full version" → assert full variant + EcoIndex regression | ✅     |

---

## Coverage Summary

| User Story                     | Title                                              | Spec Count              | Status   |
| ------------------------------ | -------------------------------------------------- | ----------------------- | -------- |
| US-ECOCONCEPTION-LOW-DATA-MODE | Operator-controlled low-data variant for end-users | 7 @spec + 1 @regression | Complete |
| **Total**                      |                                                    | **8 tests**             |          |
