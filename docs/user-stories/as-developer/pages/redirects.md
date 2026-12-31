# URL Redirects

> **Feature Area**: Pages - URL Redirects (`redirects` AppSchema block)
> **Schema**: `src/domain/models/app/redirects/index.ts`, `src/domain/models/app/redirects/redirects-validation.ts`
> **E2E Specs**: `specs/pages/redirects.spec.ts`

---

## Overview

Restructuring an app retires URLs. The other redirect-shaped features each solve a different problem
— `access.redirectTo` handles auth denial, `forms.onSuccess` handles post-submit navigation, and the
`contentDir.index` 301 is engine-emitted for one specific collection shape.

`redirects` retires a URL declaratively, so indexed links, bookmarks and backlinks to a moved page
keep working. Each rule names a retired path, its replacement, and the HTTP status to answer with —
301 by default, because the common case is a permanent move that should transfer link equity.

---

## US-PAGES-REDIRECTS: Retire a URL without breaking its inbound links

**As a** developer restructuring an app that is already published and indexed,
**I want to** declare the retired paths and where each one now lives,
**so that** existing links, bookmarks and search results land on the replacement page instead of a
404, and the search engine consolidates the old URL's ranking onto the new one.

### Configuration

```yaml
name: my-app
languages:
  default: en
  supported:
    - code: en
      label: English
    - code: fr
      label: Français
redirects:
  - from: /products/platform
    to: /
  - from: /products/partner
    to: /partner
pages:
  - id: '1'
    name: home
    path: /
    components:
      - type: text
        element: h1
        content: Home
  - id: '2'
    name: partner
    path: /partner
    components:
      - type: text
        element: h1
        content: Partner
```

### Behavior

**Status.** `status` accepts `301` (permanent, method-rewriting), `302` (temporary,
method-rewriting), `307` (temporary, method-preserving) and `308` (permanent, method-preserving).
Omitting it means `301` — the retired-URL default. The value is not materialized into the decoded
config; the runtime applies the default.

**Locale.** `from` is matched the way `pages[].path` is authored. A page declared `path: /about` is
served by the router at `/about`, `/en/about` and `/fr/about`, so a `from` written without a
language prefix matches that same set — the bare path and every language-prefixed variant. A path
`to` then inherits the language that was matched, so a French visitor to `/fr/products/platform`
lands on `/fr/`, never on the English `/`. A `from` that already begins with a configured language
segment (`/fr/produits`) is matched literally and fires for that locale only, exactly like an
explicitly per-locale page path. An absolute `http(s)` `to` is used verbatim — it leaves the app, so
there is no locale to carry.

**Precedence.** Redirects are evaluated after the API, auth and SEO routes, after the
public-directory route, and before page resolution. The two boundaries are deliberate:

- A real file in the public directory always wins. A redirect rule can never hijack a shipped static
  asset — `curl -fsSL https://example.com/install | sh` keeps receiving `public/install` even if a
  rule is later declared at `/install`.
- A redirect always beats page resolution and the 404 catch-all, which is what lets it answer a path
  the app no longer declares.

**One hop.** A matched request emits exactly one redirect response; the target is never re-matched
against the table. `Location` is always literally what was authored, so a chain `A → B` plus
`B → C` sends a visitor to `B`, not to `C`. Write `A → C` if that is what you mean.

**Query strings.** The incoming query string is preserved onto the target, so campaign and analytics
parameters survive the move. `from` may not itself contain a `?` — the query is not part of the
match key, and encoding one there would be silently ignored.

### Validation

These are configuration errors, caught by `sovrium validate` before the app boots rather than
surfacing as strange runtime behavior:

| Error                                                                  | Why it is rejected                                                                                                                   |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Duplicate `from`                                                       | One path with two targets is ambiguous — nothing can decide which rule wins.                                                         |
| Self-redirect (`from` === `to`)                                        | Loops the browser forever. Also caught when the target only differs by a query string, since the query is not part of the match key. |
| Cycle (`A → B → A`, or any longer ring)                                | One-hop resolution stops the SERVER looping, but not the browser: it follows `A → B`, then `B`'s own rule back to `A`, forever.      |
| `from` shadows a declared page                                         | Redirects are evaluated first, so the page would still exist in the config, render nowhere, and give no clue why.                    |
| Protocol-relative `to` (`//host`)                                      | A browser resolves it as an absolute cross-origin URL, and a path target stays on this origin.                                       |
| Empty `redirects: []`                                                  | Declare at least one rule or omit the key.                                                                                           |
| Locale-agnostic `from`, `to` beginning with a configured language code | The `from` matches every locale variant and the `to` is then prefixed again — `/en/docs` → `/en/en/docs`. `APP-PAGES-REDIRECTS-016`. |
| `to` differing from `from` only by a trailing slash                    | Trailing slashes are normalized (DEC-079), so the target would redirect straight back. `APP-PAGES-REDIRECTS-018`.                    |

A page path carrying a `:param` segment is deliberately NOT treated as a collision: retiring one
article out of a dynamic collection (`from: /blog/old-post` against a `/blog/:slug` page) is a
normal migration, and the redirect correctly wins because it is registered first.

Static files cannot be checked at decode time — the public directory is a runtime concern the schema
has no view of. That half is solved by mount order instead (see Precedence above): what the schema
can know it rejects loudly, and what only the runtime knows the ordering makes safe.

### Acceptance Criteria

| Spec ID                 | Criterion                                                                                                                                                                                | Status |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-REDIRECTS-001 | A retired path answers 301 with `Location` set to the declared target                                                                                                                    | ✅     |
| APP-PAGES-REDIRECTS-002 | An explicit `status` is honoured instead of the 301 default                                                                                                                              | ✅     |
| APP-PAGES-REDIRECTS-003 | A locale-agnostic `from` also matches locale-prefixed variants, preserving the locale                                                                                                    | ✅     |
| APP-PAGES-REDIRECTS-004 | A `from` carrying a language prefix matches that locale only                                                                                                                             | ✅     |
| APP-PAGES-REDIRECTS-005 | A public-directory file wins over a redirect declared at the same path                                                                                                                   | ✅     |
| APP-PAGES-REDIRECTS-006 | The incoming query string is preserved onto the target                                                                                                                                   | ✅     |
| APP-PAGES-REDIRECTS-007 | An absolute http(s) target is used verbatim                                                                                                                                              | ✅     |
| APP-PAGES-REDIRECTS-008 | Resolution is one hop: a chained target is not followed server-side                                                                                                                      | ✅     |
| APP-PAGES-REDIRECTS-009 | Paths with no matching rule are untouched (pages render, unknown paths still 404)                                                                                                        | ✅     |
| APP-PAGES-REDIRECTS-010 | `sovrium validate` rejects a redirect cycle                                                                                                                                              | ✅     |
| APP-PAGES-REDIRECTS-011 | `sovrium validate` rejects a `from` that shadows a declared page                                                                                                                         | ✅     |
| APP-PAGES-REDIRECTS-012 | `sovrium validate` rejects a duplicate `from` and a self-redirect                                                                                                                        | ✅     |
| APP-PAGES-REDIRECTS-016 | `sovrium validate` rejects a locale-agnostic `from` whose `to` begins with a configured language code                                                                                    | ✅     |
| APP-PAGES-REDIRECTS-018 | `sovrium validate` rejects a target that differs from its `from` only by a trailing slash                                                                                                | ✅     |
| APP-PAGES-REDIRECTS-019 | A `:name` segment in `from` retires a whole family of URLs, carrying the captured segment onto the target, in every locale                                                               | ✅     |
| APP-PAGES-REDIRECTS-020 | A captured segment can land in the target's query string, encoded for where it lands, with the incoming query appended after the target's own                                            | ✅     |
| APP-PAGES-REDIRECTS-021 | A literal `from` wins over a parametrised one that would also match, and `sovrium validate` refuses a target naming a `:name` its `from` never captures                                  | ✅     |
| APP-PAGES-REDIRECTS-022 | A path target ending in a fragment (`/#questions`, `/pricing#plans`) validates, and answers with the language prefix first, then the path and the query strings, the fragment last       | ✅     |
| APP-PAGES-REDIRECTS-023 | A fragment never lets a path target leave this origin: `//host/#x`, `/\host/#x` and a tab-bearing path stay refused, and a fragment reading like a host or a scheme lands on this origin | ✅     |

### Retiring a family of URLs (`APP-PAGES-REDIRECTS-019` … `-021`)

Renaming a section retires every URL under it, and one rule per record does not scale. A `from` segment written `:name` matches any ONE segment and captures it, exactly as a page path's `:name` does, and the target writes it back wherever it names the same `:name` — in the path or in the query:

```yaml
redirects:
  - from: /tables/:table
    to: /records/:table
  - from: /tables/:table/access/:record
    to: /records/:table?record=:record&tab=access
  - from: /users/invitations
    to: /users?tab=invitations
  - from: /users/:email
    to: /users?user=:email
```

- A `:name` matches exactly one segment: `/tables/contacts/export` and the bare `/tables` are not matched by `/tables/:table`.
- A captured value is encoded for where it lands, so `/users/ada%40example.com` becomes `/users?user=ada%40example.com`.
- The incoming query string is appended after the target's own, as for any rule.
- A literal `from` wins over a parametrised one that would also match, whatever the declaration order — so `/users/invitations` is retired separately from `/users/:email`.
- A target naming a `:name` that its `from` never captures is refused by `sovrium validate`: left in, it would be sent literally and every visitor would land on the same 404.
- Resolution stays one hop, and the cycle and self-redirect checks treat a `:name` segment as matching any segment.

### Landing on a section of a page (`APP-PAGES-REDIRECTS-022`, `-023`)

A retired page often lives on as a section of another: the old questions page is now the `#questions` section of the home page. A path target may end in a fragment, `to: '/#questions'` or `to: '/pricing#plans'`, so the rule is the same in development, staging and production.

The `Location` is built in one order: the language prefix the request matched, the path, the target's own query string, the incoming query string, then the fragment, which a browser never sends and would otherwise swallow anything written after it. `/fr/old-questions?utm_source=newsletter` answers `/fr/?utm_source=newsletter#questions`. A `:name` captured by `from` fills the path and the query, never the fragment, which is written as authored. `from` still refuses `#`: a browser never sends one.

A path target stays on this origin, judged by the one canonical check (`isSafeRedirectPath` in `src/domain/kernel/url/redirect-safety.ts`): `//host/#x`, `/\host/#x` and a path holding a tab are refused, and a fragment that reads like a host or a scheme (`/#//evil.example`, `/#javascript:…`) is only a fragment of a page on this origin. Code: `RedirectToSchema` in `src/domain/models/app/redirects/redirect.ts` and `appendSearch` in `src/domain/models/app/redirects/redirect-matcher.ts`.

### Notes

**Two loop checks need the app around the rule (`APP-PAGES-REDIRECTS-016`, `-018`).** See
[DEC-079](../../decisions.md).

**Double locale prefix (`-016`).** `{ from: '/docs', to: '/en/docs' }` would send `/fr/docs` to
`/fr/en/docs`. The check needs the configured language codes, so it lives in
`redirects-validation.ts` (which receives the surrounding `App`) and not in `RedirectsSchema`.

**Trailing-slash self-loop (`-018`).** `{ from: '/x', to: '/x/' }` would loop, since trailing
slashes are normalized. `toComparablePath` strips trailing slashes, so the self-redirect check and
the cycle detector both see it. The root is kept: `{ from: '/products/platform', to: '/' }` and `{
from: '/fr/produits', to: '/fr/' }` validate.

The `localizeTarget: false` self-loop is the sibling check and lives with the flag that causes it,
in [`US-PAGES-REDIRECTS-NON-LOCALIZED`](./redirects-non-localized.md) (`APP-PAGES-REDIRECTS-017`).

### Implementation References

- **Schema**: `src/domain/models/app/redirects/index.ts` (`redirects[].from`, `.to`, `.status`)
- **Schema**: `src/domain/models/app/redirects/redirects-validation.ts` (page-shadowing cross-validation)
- **Mount point**: `src/infrastructure/server/server.ts` (after `setupStaticAssets`, before
  `setupPageRoutes`)
- **Locale precedent**: `src/presentation/api/pages/page-routes.ts`
  (`setupLanguageRoutes` — the reachability surface `from` must mirror)
- **Redirect precedent**: `src/presentation/api/pages/content-dir-index-redirect-routes.ts`
- **E2E Spec**: `specs/pages/redirects.spec.ts`
