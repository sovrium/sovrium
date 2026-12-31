# Public Routes

> **Feature Area**: Forms — Routing & URL surface
> **Schema**: `src/domain/models/app/forms/path.ts`

## US-FORMS-PUBLIC-ROUTES: Public Routes for Standalone Forms

**As a** developer,
**I want to** expose forms at predictable URLs — both a canonical `/forms/{name}` and an optional friendly `path` like `/contact` — and have Sovrium reject path collisions between forms and pages at validation time,
**so that** my submitters land on a working URL the first time, my marketing links stay readable, and configuration mistakes that would silently shadow a page route fail loudly during validation instead of in production.

### Overview

Every form in `app.forms[]` is reachable at the canonical route `/forms/{name}` regardless of configuration. When `path` is set on a form, the form is also served at that custom path AND at the canonical path simultaneously — no redirects, no surprises, both URLs render the same form. Forms without a `path` are NOT private; they are simply only reachable at the canonical `/forms/{name}` route.

`path` is an addressing feature, never an authorization one. The two URLs are two doors into one form, so they must reach the same decision about the caller: the same [`access`](./access-control.md) gate, the same [`availability`](./availability.md) window, and the same `$user.*` prefill resolution — which in turn means the request's session has to be attached on both routes. "The same HTML" is therefore shorthand for the stronger contract: the same rendering **and** the same decision, for every caller.

The canonical route is not the only doorway either. A form declaring `layout: multi-step` also answers on `GET /api/forms/{name}/steps/{stepId}` and `POST /api/forms/{name}/steps/{stepId}/advance`, which render and advance the very same fields. Every route that can reach a form's content carries the form's gate with it.

The single most important rule of routing: a `forms[].path` MUST NOT collide with any `pages[].path`. Sovrium's app schema validator runs a cross-validation filter at the root that fails the config when two definitions claim the same URL, with an error message that names both the form and the page. There is no "first one wins" precedence — collisions are configuration bugs.

There is no embed route. Every Sovrium page answers `frame-ancestors 'none'` (DEC-264). A form reaches another page of the app through `formRef`, and another website through the launcher script of [embed-launcher.md](./embed-launcher.md), which only a form declaring `embed.enabled` answers, and only for the origins the operator names.

### Configuration

Form with custom path:

```yaml
forms:
  - id: 1
    name: contact
    title: Contact Sales
    path: /contact # served at /contact AND /forms/contact
    submitTo: { table: leads }
    fields:
      - { kind: table-field, column: email }
```

Form without a custom path (canonical only):

```yaml
forms:
  - id: 2
    name: feedback
    title: Send Feedback
    # no path -> only /forms/feedback
    submitTo: { storeSubmission: true } # ledger only
    fields:
      - { kind: standalone, name: message, inputType: long-text }
```

Path collision — fails validation:

```yaml
pages:
  - id: contact-page
    name: contact-page
    path: /contact

forms:
  - id: 1
    name: contact
    path: /contact # ❌ collides with pages[0].path
    submitTo: { storeSubmission: true }
    fields:
      - { kind: standalone, name: message }
```

### Path Format

The `forms[].path` field follows the same rules as `pages[].path`:

- Must start with `/`.
- Must be a static path — dynamic segments like `:id` are NOT supported on forms (a form is not a record-backed view).
- Trailing slashes are normalized off (`/contact/` becomes `/contact`).
- Reserved prefixes (`/api/`, `/admin/`, `/forms/`, `/auth/`) are rejected with a clear error so a form cannot shadow a built-in route.

### How a Shared Link to a Form Previews (AC454 to AC457)

A form travels by link more than by menu: in a chat, a mail, a social post. Every form page therefore shares a card: its `og:title` is the form's title, and its `og:description` and meta description are the form's description, else its title. A form names what it wants instead under `meta`:

```yaml
forms:
  - id: 1
    name: customer-survey
    title: Customer survey 2026
    description: Ten questions about your year with us.
    submitTo: { table: survey_answers }
    meta:
      description: Five minutes, ten questions, and a coffee on us at the next visit.
      image: /images/survey-card.png
      imageAlt: A survey card beside a cup of coffee
      noindex: true
    fields:
      - { kind: table-field, column: email }
```

- `meta.description` (at most 160 characters, a `$t:` key allowed) replaces the form's description in the card and in the meta description.
- `meta.image` adds `og:image`, sent as a full address on the host the request arrived on, with `og:image:alt` from `meta.imageAlt`, and the Twitter card becomes `summary_large_image`. A form without an image sends a `summary` card and no `og:image`. The image follows a page's sharing-image rule: a site path or an `http(s)` address, never AVIF.
- `meta.noindex: true` writes `noindex, nofollow` on the form's page at both its addresses, its closed page included. A form that does not set it carries no robots tag.

A form page draws no consent banner. It runs no tracker and sets no cookie before a submission, so a banner there would ask for a choice that gates nothing.

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                                                                                                                                                                  | Status |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-FORMS-009                         | Every form is reachable at the canonical route `/forms/{name}` with HTTP 200, regardless of whether `path` is configured                                                                                                                                                                                                                   | ✅     |
| APP-FORMS-010                         | When `forms[].path` is set, the form is served at that path AND at `/forms/{name}` simultaneously (no redirect; both routes render the same HTML **and reach the same access + availability decision for the same caller**)                                                                                                                | ✅     |
| APP-FORMS-011                         | A request to `/forms/{name}` for a name that does not exist in `forms[]` returns HTTP 404                                                                                                                                                                                                                                                  | ✅     |
| APP-FORMS-013                         | A `forms[].path` that collides with any `pages[].path` fails app schema validation with an error naming both the form and the page                                                                                                                                                                                                         | ✅     |
| APP-FORMS-014                         | A `forms[].path` that does not start with `/` fails validation with a clear format error                                                                                                                                                                                                                                                   | ✅     |
| APP-FORMS-015                         | A `forms[].path` using a reserved prefix (`/api/`, `/admin/`, `/forms/`, `/auth/`) fails validation with an error naming the reserved prefix                                                                                                                                                                                               | ✅     |
| APP-FORMS-281                         | After a native (non-JavaScript) submit the visitor is sent back to the page they came from only when its path is a same-origin path; a Referer whose path names another host (`//evil.example/…`, `/\evil.example/…`) sends them to `/`                                                                                                    | ✅     |
| APP-FORMS-454                         | A form with `meta.description`, `meta.image` and `meta.imageAlt` shares a card on its own page: `og:title` is the form title, `og:description` and the meta description are `meta.description`, `og:image` is the image as a full address on the requested host, `og:image:alt` is its text, and the Twitter card is `summary_large_image` | ✅     |
| APP-FORMS-455                         | A form without `meta` still shares a card: `og:title` is its title, `og:description` its description (else its title), the Twitter card is `summary`, and no `og:image` is sent                                                                                                                                                            | ✅     |
| APP-FORMS-456                         | A form with `meta.noindex: true` answers a `noindex, nofollow` robots tag at its canonical address, at its `path` and on its closed page, while a form that does not set it answers no robots tag                                                                                                                                          | ✅     |
| APP-FORMS-457                         | A form whose `meta.image` names an AVIF file, or whose `meta.description` is longer than 160 characters, is refused when the config is read, the message naming the key                                                                                                                                                                    | ✅     |
| APP-FORMS-589                         | `/forms/{name}/qr.svg` answers an SVG QR code of the form's absolute address, at its `path` when it declares one, on the instance's `BASE_URL`, with `?lang=` of a declared language carried into the address and any other query left out                                                                                                 | ✅     |
| APP-FORMS-590                         | The address a code encodes never follows the request's `Host` header, the answer is `image/svg+xml`, inline with a file name, never stored by a cache, and the image is named « QR code for <form title> », its markup printed as text                                                                                                     | ✅     |
| APP-FORMS-591                         | The code of a draft form, of a form gated by a role to a signed-out visitor or an account without the role, and of an unknown name answer alike: status, content type, cache control and body; a form behind a shared password draws its code                                                                                              | ✅     |
| APP-FORMS-592                         | Reading a code writes nothing: no submission, no analytics event and no cookie                                                                                                                                                                                                                                                             | ✅     |
| APP-FORMS-598                         | With no `BASE_URL` and a server listening on every address, a form's code answers as an unknown name, and the server prints one warning at boot naming `BASE_URL`                                                                                                                                                                          | ✅     |
| APP-FORMS-599                         | The code of a form that only requires a sign-in answers as an unknown name to a signed-out visitor, and the image is named in the language asked: « Code QR du formulaire <form title> » with `?lang=fr`                                                                                                                                   | ✅     |
| APP-FORMS-601                         | A form sent from its own address by a browser without scripts and answered with a `message` success shows that message, and the record is stored once                                                                                                                                                                                      | ✅     |
| APP-FORMS-PUBLIC-ROUTES-QR-REGRESSION | A café prints the code of its booking form and a stranger cannot learn of the staff survey from its code                                                                                                                                                                                                                                   | ✅     |

### Validation Errors (illustrative messages)

- `Path collision: forms[0] "contact" path "/contact" conflicts with pages[3] "contact-page" path "/contact"`
- `forms[1] "support": path "support" must start with "/"`
- `forms[2] "admin-form": path "/admin/form" uses reserved prefix "/admin/"`

### A QR Code Of The Form's Address (APP-FORMS-589 to -592, -598, -599)

Every form has a QR code, to print on a poster or a table card: `GET /forms/{name}/qr.svg`
answers an SVG of the form's absolute address ([DEC-1441](../../decisions.md), amended by
[DEC-1451](../../decisions.md)).

- **The address is the instance's own**: `BASE_URL` (else the server's own address), followed by
  the form's `path` when it has one, else `/forms/{name}`. The request's `Host` header never decides
  it. `?lang=fr` (a declared language) adds `?lang=fr` to the address; any other query is ignored.
- **No `BASE_URL` on a server listening on every address** (`0.0.0.0`, `::`): no code is drawn,
  the route answers as an unknown name, and the boot prints one warning naming `BASE_URL`. The
  origin is read by the one helper the short links' codes use too.
- **It answers as the form does**: a draft, an unknown name, a form that requires a sign-in to a
  signed-out visitor, and a form gated by roles or email domains to someone outside them all answer
  the same `404`. A form behind a shared password, and a closed form, draw their code.
- **The answer** is `image/svg+xml`, inline, named `<name>-qr.svg`, `Cache-Control: no-store`, an
  image named « QR code for <form title> » (« Code QR du formulaire <form title> » with `?lang=fr`).
  Reading it records nothing.

**Unit contract** (no E2E id; [DEC-1451](../../decisions.md) point 7): a form's code is computed once
per form and declared language for the life of a config; a second read of the same code runs no
encoder, and a new config read starts afresh.

### Implementation References

- **Schema**: `src/domain/models/app/forms/path.ts` — `FormPathSchema` with format rules
- **Schema**: `src/domain/models/app/index.ts` — the forms-vs-pages path collision filter
- **Routing**: `src/presentation/api/forms/routes.ts` — `chainFormRoutes` registers the canonical route and every custom-`path` alias; both run the same pre-render gate as `handleGetForm`
- **Session**: `src/presentation/api/compose-api-routes.ts` — `authMiddleware` covers `/forms/*` and each registered `forms[].path`
- **Related**: [access-control.md](./access-control.md) — the gate the alias carries (APP-FORMS-170..173)
- **Related**: [availability.md](./availability.md) — the window the alias carries (APP-FORMS-174)
- **Related**: [standalone-forms.md](./standalone-forms.md) — base `forms[]` shape
- **Related**: [embedded-in-pages.md](./embedded-in-pages.md) — inline render via `formRef` does not consume a path
- **Schema (sharing card)**: `src/domain/models/app/forms/meta.ts` — `FormMetaSchema`, the form's `meta` key; the image rule reuses `src/domain/models/app/pages/meta/sharing-image-validation.ts`
- **Head (sharing card)**: `src/presentation/render/forms/form-head.tsx` (the form page head) and `src/presentation/render/forms/form-closed-renderer.tsx` (the closed page head); a site-path image is made absolute the way `src/presentation/render/page/sharing-image-address.ts` does for pages
- **Related**: [../pages/creating-pages.md](../pages/creating-pages.md) — sister `pages[].path` semantics
