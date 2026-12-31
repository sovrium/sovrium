# URL Redirects — Non-Localized Targets

> **Feature Area**: Pages - URL Redirects (`redirects` AppSchema block) — non-localized targets
> **Schema**: `src/domain/models/app/redirects/index.ts`
> **E2E Specs**: `specs/pages/redirects-non-localized.spec.ts`
> **Parent story**: [`redirects.md`](redirects.md) → `US-PAGES-REDIRECTS`

---

## Overview

A path `to` inherits the language matched by `from`, and some targets have no locale to inherit.
`localizeTarget: false` sends such a target as written.

---

## US-PAGES-REDIRECTS-NON-LOCALIZED: Retire a localized URL that points at a non-localized surface

> **Status**: `[x]` Complete. Decision record: `decisions.md` → DEC-069.

**As a** developer retiring a localized URL that should now point at a surface outside the locale
namespace — an admin console, a webhook receiver, a health endpoint, a static asset path,
**I want to** declare that the target must be emitted verbatim rather than inheriting the matched
language prefix,
**so that** the redirect lands somewhere that actually serves, instead of manufacturing a 404 under
a language prefix the target never had.

### When a target has no locale

`to` inherits the language matched by `from`, which is right for the common case: a French visitor to `/fr/products/platform` lands on `/fr/`, not on the English `/`. A target outside the locale namespace has no such variant. `{ from: '/login', to: '/_admin/login' }` would answer `/fr/login` with `/fr/_admin/login`, an address that does not exist.

An absolute `http(s)` `to` is used verbatim too, but it hardcodes the origin, so the config would differ per environment. Sovrium mounts `/_admin/*` on any app that configures `auth`, so any app can need this when it retires a localized URL.

### Design — `localizeTarget: false`

An explicit, per-rule opt-out, `true` by default:

```yaml
redirects:
  - from: /login
    to: /_admin/login
    localizeTarget: false
```

`from` matches every locale variant — `/login`, `/en/login` and `/fr/login` all fire. Only the
emitted `Location` differs: it is the authored `to`, verbatim.

**Why the name is `localizeTarget` and not `localize`.** A bare `localize: false` is ambiguous about
which side it governs, and the two sides need opposite treatment: `from` must still match all
locales (or the French visitor gets no redirect at all), while `to` must not be prefixed. Naming the
side is what keeps the field from being read as "turn i18n off for this rule".

**No path convention stands in for it.** A webhook receiver at `/webhooks/stripe`, a health endpoint
at `/health` and an asset path at `/assets/…` need the opt-out as much as `/_admin`, and only a
named key can be read and searched for in the config.

### Acceptance Criteria

| Spec ID                 | Criterion                                                                                                                      | Status |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-REDIRECTS-013 | With `localizeTarget: false`, a locale-prefixed `from` still matches and the emitted `Location` is the authored `to`, verbatim | ✅     |
| APP-PAGES-REDIRECTS-014 | `localizeTarget` defaults to `true`: omitting it preserves the locale-inheriting behaviour exactly                             | ✅     |
| APP-PAGES-REDIRECTS-015 | `sovrium validate` rejects `localizeTarget` on an absolute `http(s)` target (**either value**), since both are inert there     | ✅     |
| APP-PAGES-REDIRECTS-017 | `sovrium validate` rejects a `localizeTarget: false` target that equals its own `from` under a configured language code        | ✅     |

### Notes

**A target equal to its own `from` is refused (`APP-PAGES-REDIRECTS-017`).** See
[DEC-079](../../decisions.md). `{ from: '/docs', to: '/en/docs', localizeTarget: false }` reads as
the obvious way to send a bare path to its English page. It is not: `from` matches every locale
variant, so `/en/docs` matches too and the verbatim target would send it back to `/en/docs`, a loop
in the browser. `sovrium validate` refuses it.

**The check is narrow.** It fires only when the verbatim `to` equals `from` under some configured
language code. Two shapes validate:

- `{ from: '/login', to: '/_admin/login', localizeTarget: false }` — the rule a site with localized
  URLs writes.
- `{ from: '/legacy', to: '/en/docs', localizeTarget: false }` — odd, since the target is pinned to a
  single locale, but it does not loop, so it is NOT rejected. The validator refuses loops, not
  questionable taste.

The two other loop checks, a double locale prefix and a trailing-slash self-loop, live with
[`US-PAGES-REDIRECTS`](./redirects.md) as `APP-PAGES-REDIRECTS-016` and `-018`. All three sit in
`redirects-validation.ts` behind `validateAllRedirectRules`.

### Implementation References

- **Schema**: `src/domain/models/app/redirects/index.ts` — `redirects[].localizeTarget`, plus the
  `Schema.filter` on `RedirectsSchema` that rejects the flag on an absolute target. The rejection
  lives here, beside the field, and **not** in `redirects-validation.ts`: that module exists for
  CROSS-BLOCK validation (a `from` shadowing a `pages[].path`), which needs the surrounding `App`.
  This rule needs only the redirect table, so it stays a decode-time filter on the block itself.
  That module also exports `isAbsoluteRedirectTarget`, shared with the matcher as
  `stripLanguagePrefix` is: config-side validation and request-side matching must not disagree about
  what "absolute" means, or a rule could pass `sovrium validate` and then behave differently at
  runtime.
- **Runtime**: `src/domain/models/app/redirects/redirect-matcher.ts` — `localizeTargetPath` skips
  the prefix when `localizeTarget === false` (strict `=== false`, so an omitted field keeps
  inheriting).
- **Unit tests**: `src/domain/models/app/redirects/redirect.test.ts` (decode + both rejected
  values), `src/domain/models/app/redirects/redirect-matcher.test.ts` (all three locale variants,
  the untouched default, and query-string preservation across the opt-out).
- **E2E Spec**: `specs/pages/redirects-non-localized.spec.ts`
