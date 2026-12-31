# Short Links

> **Feature Area**: Links - Short link resolution (`links` AppSchema block)
> **Schema**: `src/domain/models/app/links/`, `src/domain/models/app/links/links-validation.ts`
> **E2E Specs**: `specs/links/short-links.spec.ts`

---

## Overview

A short link is a stable, shareable address the app owns: `https://your-app.example/l/spring-promo`. It
is short enough to print, memorable enough to say out loud, and — unlike the destination it points at
— it can be re-pointed later without reprinting anything.

`links[]` declares them in config, so they are reviewed in git, diffable, and identical across
staging and production. Links can also be minted at runtime from the admin console; when both declare
the same slug, **config wins** and the runtime row is shadowed with a warning. A data row must never
be able to change what a reviewed config file says.

---

## US-LINKS-SHORT-LINKS: Publish a short, stable address that can be re-pointed later

**As a** developer publishing links into the world — a newsletter, a slide deck, a printed flyer,
**I want to** declare short links in my app's config and serve them from my own domain,
**so that** I can re-point or retire a destination without reprinting anything, and the click data
lands in my own database instead of a third-party redirector's.

### Configuration

```yaml
name: my-app
links:
  - slug: spring-promo
    to: https://example.com/pricing
    title: Spring promo — pricing page

  - slug: deck
    to: https://example.com/investor-deck.pdf

  # A weighted rotation: three visitors in four see variant A
  - slug: ab-test
    targets:
      - to: https://example.com/variant-a
        weight: 3
      - to: https://example.com/variant-b
        weight: 1
```

### Resolution

| Request               | Response                                                                      |
| --------------------- | ----------------------------------------------------------------------------- |
| `/l/spring-promo`     | `302` to the destination, `Cache-Control: no-store`, one click event recorded |
| `/l/Spring-Promo`     | `301` to `/l/spring-promo` — one canonical address per link                   |
| `/l/unknown`          | `404`, no click event recorded                                                |
| `/l/spring-promo.svg` | `200 image/svg+xml` — the QR code (see [QR codes](qr-codes.md))               |

**`Cache-Control: no-store` is not incidental.** A cached redirect would keep sending visitors to the
old destination after it was re-pointed, and would silently defeat both the click cap and the expiry
window — the browser would never ask again. It is the reason a link answers 302 and a redirect
answers 301.

### Precedence

Link routes mount **after static assets** and **before both redirects and page resolution**:

```
api → static assets → LINKS → redirects → pages
```

_After static assets_, so a real shipped file always wins — a link can never hijack a path the public
directory already serves. _Before page resolution_, which is mandatory rather than stylistic: the
language router registers `/:lang/*` and renders its 404 terminally rather than falling through, so a
link mounted after pages would never be reached at all.

### The reserved namespace

`/l` is reserved wholesale, including the bare segment. `sovrium validate` rejects any `pages[].path`,
`forms[].path` or `redirects[].from` inside it, after stripping any language prefix — so a French page
declared at `/fr/l/offres` is caught, because it resolves to `/l/offres`, which is exactly what the
link route answers.

The check runs **unconditionally**, not only when links are declared. The namespace is reserved by the
product, not by the presence of config; gating it would let a `/l/pricing` page ship working and break
the day the first link was added.

`/fr/l/{slug}` is not a thing, and cannot become one: language codes are two letters
(`LanguageCodeSchema` is `/^[a-z]{2}$/`), so `l` can never be one. This is deliberate rather than a
limitation — a locale-prefixed variant would be a second address for the same link, splitting its
click attribution across URLs no dashboard could reunite.

### Validation errors (illustrative messages)

| Error                                | Why it is rejected                                                                                                                    |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| Uppercase or dotted slug             | One canonical address per link. Dot-free also makes the `.svg` suffix an exact discriminator, so one handler serves both.             |
| Duplicate `slug`                     | One URL with two destinations is ambiguous — the config's meaning would depend on array order.                                        |
| Reserved slug (`overview`, `series`) | The admin API already serves `/api/admin/links/overview`, so such a link would resolve publicly but be invisible to its own operator. |
| Both `to` and `targets`              | `to` is single-destination sugar for a one-element list; declaring both leaves no answer to which destination wins.                   |
| Neither `to` nor `targets`           | A link with no destination cannot resolve.                                                                                            |
| Protocol-relative `to` (`//host`)    | A browser resolves it as an absolute cross-origin URL, so a target that reads as a local path would silently leave the origin.        |
| `to` pointing at `/l/…`              | Chaining links burns a click event on the intermediate slug and can be arranged into a ring.                                          |
| A page, form or redirect under `/l`  | Link routes are matched first, so it would be permanently unreachable with nothing saying why.                                        |
| Empty `links: []`                    | Declare at least one link or omit the key.                                                                                            |

A link shortener is an **open redirect by design** — pointing off-site is the product. What makes that
safe is the write authority (config reviewed in git, or an admin-authenticated write), not a
same-origin check. The destination pattern's narrower job is to reject the forms that are never
intentional.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                                        | Status |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-LINKS-SHORT-LINKS-001          | A declared link answers `/l/{slug}` with 302 and `Location` set to its destination                                                                                                                                                                               | ✅     |
| APP-LINKS-SHORT-LINKS-002          | The 302 carries `Cache-Control: no-store`, so a re-pointed link takes effect immediately                                                                                                                                                                         | ✅     |
| APP-LINKS-SHORT-LINKS-003          | An unknown slug answers 404 and records no click event                                                                                                                                                                                                           | ✅     |
| APP-LINKS-SHORT-LINKS-004          | A slug differing only in case answers 301 to the canonical lowercase address                                                                                                                                                                                     | ✅     |
| APP-LINKS-SHORT-LINKS-005          | `sovrium validate` rejects an uppercase, dotted, or otherwise malformed slug                                                                                                                                                                                     | ✅     |
| APP-LINKS-SHORT-LINKS-006          | `sovrium validate` rejects a duplicate slug, naming it                                                                                                                                                                                                           | ✅     |
| APP-LINKS-SHORT-LINKS-007          | `sovrium validate` rejects a reserved slug (`overview`, `series`)                                                                                                                                                                                                | ✅     |
| APP-LINKS-SHORT-LINKS-008          | `sovrium validate` rejects a link declaring both `to` and `targets`, and one declaring neither                                                                                                                                                                   | ✅     |
| APP-LINKS-SHORT-LINKS-009          | `sovrium validate` rejects a protocol-relative destination and one pointing back into `/l/`                                                                                                                                                                      | ✅     |
| APP-LINKS-SHORT-LINKS-010          | `sovrium validate` rejects a page, form or redirect declaring a path under `/l`, including locale-prefixed                                                                                                                                                       | ✅     |
| APP-LINKS-SHORT-LINKS-011          | A public-directory file wins over a link declared at the same path                                                                                                                                                                                               | ✅     |
| APP-LINKS-SHORT-LINKS-012          | `/l/{slug}` is public: an anonymous visitor gets the 302 with no session and no auth challenge                                                                                                                                                                   | ✅     |
| APP-LINKS-SHORT-LINKS-013          | A destination ending in a fragment (`/pricing#plans`) validates, and the 302 carries the campaign parameters in the query string, the fragment last, for a path and an absolute address alike                                                                    | ✅     |
| APP-LINKS-SHORT-LINKS-014          | `sovrium validate` refuses a destination written as a path that a browser resolves to another site (`/\host/pricing`), with or without a fragment, naming the link, the destination and the `https://` form to write instead. A path holding a tab stays refused | ✅     |
| APP-LINKS-SHORT-LINKS-015          | An app declaring a destination written as a path that a browser resolves to another site (`/\host/pricing`) does not start, naming the link and the `https://` form; written as `https://host/pricing` it starts and the link answers 302 to it                  | ✅     |
| APP-LINKS-SHORT-LINKS-REGRESSION   | Declare, resolve, canonicalize, miss, and reject: the full config-link contract in one workflow                                                                                                                                                                  | ✅     |
| APP-LINKS-SHORT-LINKS-REGRESSION-2 | Author a link table, harden it, and have every ambiguous form refused — the decode-time contract as one workflow                                                                                                                                                 | ✅     |

### A destination landing on a section, and one that only looks local (`-013`, `-014`)

A destination may end in a fragment, `/pricing#plans` as well as `https://docs.example.com/guide#install`. The campaign parameters, the incoming query string and the destination's own go into the query string, before the fragment, so the destination's analytics see them.

A link may send its visitor to any site, so the destination's rule is not "stay on this origin" as a redirect's is. It is "say where you go": a hand-off is written as an explicit `https://` address. A path whose first slash is followed by a backslash reads as a page of this app while a browser resolves it to another site; `sovrium validate`, `sovrium start` and `sovrium build` refuse it, naming the `https://` form (DEC-1814). Whitespace in a destination is refused too. Pointers: `LINK_DESTINATION_PATTERN` in `src/domain/models/app/links/destination.ts`, `buildDestinationUrl` in `src/domain/models/app/links/link-resolver.ts`.

### Implementation References

- **Schema**: `src/domain/models/app/links/index.ts` (`LinksSchema`, `linkTargets`)
- **Namespace validation**: `src/domain/models/app/links/links-validation.ts`
- **Resolver**: `src/domain/models/app/links/link-resolver.ts`
- **Route mount**: `src/presentation/api/links/routes.ts` — with `link-gate.ts`, `link-click-analytics.ts` and `link-responses.ts` beside it

### Cross-references

- [Lifecycle](lifecycle.md) — when a link stops resolving
- [Click events](click-events.md) — what each resolution records
- [URL redirects](../pages/redirects.md) — the sibling feature, and why neither absorbs the other
