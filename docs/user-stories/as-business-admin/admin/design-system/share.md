# Design System Share Link

> **Feature Area**: Native Admin Dashboard — publishing the design system to someone with no account
> **Schema**: `system.design_system_shares` (data, not config), `src/domain/models/api/admin/design-system/design-system.ts` (the reused projection), `src/domain/models/app/tables/internal-tables.ts` (registry)
> **E2E Specs**: `specs/admin/design-system/share.spec.ts`
> **Decision**: ADR-022 **A3 Part 2**, DEC-084 D1/D3 (the `/l/{slug}` shape this follows)

---

## Overview

A design system exists for an audience a charter names explicitly: _"team members, collaborators, and external partners"_ — designers, agencies, client stakeholders. `/_admin/design-system` is for admins, and nobody is going to be issued a login on the operator's instance so they can look at a colour ramp.

A3 Part 2 authorises exactly one way out:

| Path                                         | Guard                                         | What it is                                                                      |
| -------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------- |
| `GET /s/design-system/{token}`               | **possession of the token, and nothing else** | An anonymous, unlisted, revocable reader over the same projection A2 authorised |
| `POST /api/admin/design-system/shares`       | admin                                         | Mint. Returns the plaintext **once**.                                           |
| `GET /api/admin/design-system/shares`        | admin                                         | List. Metadata only — never the plaintext, never the digest.                    |
| `DELETE /api/admin/design-system/shares/:id` | admin                                         | Revoke.                                                                         |

The operator mints a link, sends it, and revokes it. **Nobody gets an account.**

### Why a platform route, and never a `pages[]` entry

This is the `/l/{slug}` shape, which DEC-084 D1 settles: _"ONE route with a database lookup… Minting a row makes a URL resolve; it does not add, remove or redefine a route."_ Minting is **creating a record**, which D1 authorises by name; nothing about the configuration document changes.

The naive alternative — writing `pages[].access` at runtime — is refused four independent times:

- **D2 forbids it outright.** There is no runtime config-mutation transport.
- **Build-time consumers would be blind to the overlay.** `getPublicPagePaths` feeds static emission and the search index; `page-cacheability` trips a page out of static caching on any non-public `access`; `check-brand-zone-drift`'s `classifyAccess` is fail-closed and unskippable.
- **The polarity is wrong.** Every operational overlay Sovrium ships is restrictive-only (DEC-084 D3). A publish toggle would be the first that _grants_ access the file did not.
- **It is structurally simpler than its own precedent.** `/l/{slug}` resolves config-first and needs a whole clause reserving config-declared slugs against shadowing. There is **no `design.shares[]` and there must not be one** — the share namespace is database-only, so there is no config namespace to shadow.

Being a platform route also buys the _unlisted_ property by construction: out of `getPublicPagePaths`, out of page-cacheability, out of the sitemap (which walks `pages[]` only), and out of the zone check, whose scope note says API and platform routes are not the app's.

### The confidentiality condition — the part that is not a quality bar

A2 could say _"there is nothing here to redact"_ and rest it on a specific claim: the design system is reconstructable from a stylesheet and a screenshot. **That is true of the tokens and false of the prose.**

Only `theme` is mirrored onto the public render path. `principles`, `voice`, `colorRoles` and `components` reach **no anonymous visitor** — they are the operator's internal authoring guidance, including per-component `dont` entries the schema itself calls _"the misuse to refuse"_. A stranger cannot reconstruct any of that from a screenshot.

A3 decides to publish them, because guidance is the half of a charter worth sending to an agency and a share emitting swatches without the rules for using them would be the value-free half. But it publishes them **as a publication**, with the operator's informed act as the thing that makes it legitimate:

> The mint affordance must state, **before the link exists**, that the share publishes the design principles, voice and tone guidance, colour roles and per-component usage rules — not only the visual tokens.

An operator who wrote `dont` entries as private notes to their own team must not learn they were public from a stranger quoting them back. **Naming the exposure at mint time is what converts a leak into a choice**, and "before" is the load-bearing word: a disclosure shown after minting informs the operator of a decision already taken.

Everything else stays out, and A3 states this in A1's own words — a reader that emits an env value or a table row _"is not a defective implementation of an authorised surface; it is an unauthorised surface."_ `ADMIN-DESIGN-SYSTEM-029` and `-033` are therefore specs on whether the feature is **allowed to exist**, not hardening to be deferred.

### Two properties of the link

**Entropy: 256 bits, as in `bootstrap-token.ts`.** SHA-256 digest at rest, plaintext returned once, never logged. Uniqueness is enforced on the **digest** column, the only one that exists at rest.

**The control is named "Create share link".** `ADMIN-DESIGN-SYSTEM-003` asserts zero buttons matching `/save|set|apply|edit|update|reset|publish/i` on the console page. "Create" is the _accurate_ word — A3: _"Minting a token is creating a record"_ — and "Publish" is not, because it names the `draft → publish` of **configuration**. `ADMIN-DESIGN-SYSTEM-031` re-asserts `003`'s three absences in the two states `003` never visits: dialog open, and token minted. The minted URL is therefore not drawn in an `<input readonly>`, which is a `textbox`. Its positive control reads the For-agents page's own `h1` plus the breadcrumb.

### Three facts about the surface

- **The console is a synthesized config page**, so the mint affordance is composed from the component library. A dialog built as an island carries its content escaped inside `data-island-props`, where `locator('form')` cannot see it — so the bound is asserted after hydration.
- **The three admin endpoints are guarded** by name in the path list of `src/presentation/api/middleware/admin-route-guards.ts` (auth and `requireAdminTier`).
- **The shares table is in the internal-table registry** (`-040`), with the digest denylisted: a link row holds a slug that is public by design, a share row holds the digest of a secret.

---

## US-ADMIN-DESIGN-SYSTEM-SHARE: The Design System, Published Behind a Revocable Link

**As a** Sovrium operator,
**I want to** hand my design system to a designer, an agency or a client stakeholder through one unlisted link I can revoke,
**so that** the people the charter was written for can actually read it, without an account on my instance and without me publishing anything I did not knowingly choose to publish.

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Status |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DESIGN-SYSTEM-029                     | The mint affordance names the prose it is about to publish before the link exists                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-DESIGN-SYSTEM-030                     | The plaintext token is returned exactly once and never re-served                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | ✅     |
| ADMIN-DESIGN-SYSTEM-031                     | The console keeps its no-edit-affordance bound in every share state                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | ✅     |
| ADMIN-DESIGN-SYSTEM-032                     | An anonymous reader holding the token is served the design system                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-DESIGN-SYSTEM-033                     | The reader emits design and theme only, never an env value, never a table row                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| ADMIN-DESIGN-SYSTEM-034                     | Revoking a share turns a working link into a 404                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | ✅     |
| ADMIN-DESIGN-SYSTEM-035                     | An unknown or malformed token is answered 404, never 403                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | ✅     |
| ADMIN-DESIGN-SYSTEM-036                     | Minted tokens are high-entropy and no two mints make them guessable                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | ✅     |
| ADMIN-DESIGN-SYSTEM-037                     | Mint and revoke are written to the audit log                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | ✅     |
| ADMIN-DESIGN-SYSTEM-038                     | `/s` is reserved against pages, forms and redirects at decode time                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | ✅     |
| ADMIN-DESIGN-SYSTEM-039                     | The reader answers no write verb and carries no edit affordance                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | ✅     |
| ADMIN-DESIGN-SYSTEM-040                     | The shares table is MCP-registered with the digest denylisted                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| ADMIN-DESIGN-SYSTEM-042                     | Clicking Revoke asks for confirmation naming what breaks (readers lose access at once and the link cannot be restored), and cancelling leaves the link working                                                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| ADMIN-DESIGN-SYSTEM-043                     | Confirming Revoke kills the link, and a revoke the server REFUSES leaves the panel showing the link as live with an error surfaced. The revoke action carries an `onError` toast whose `variant: 'error'` makes it PERSIST rather than expire, which on a security control is the difference between a warning and a slower silence; the sentence names the state the operator is in ("still active") rather than the event that did not happen, and the panel keeps the link listed because the config's `refetch` sits on the success slot only | ✅     |
| ADMIN-DESIGN-SYSTEM-REVOKE-REGRESSION       | An admin cancels a revoke and keeps the link, then confirms one and loses it                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | [ ]    |
| ADMIN-DESIGN-SYSTEM-117                     | Every live link is listed under a named panel by its id tail and creation date, with no token material anywhere                                                                                                                                                                                                                                                                                                                                                                                                                                   | ✅     |
| ADMIN-DESIGN-SYSTEM-124                     | The listing answers the read family's `{ items, total }` envelope, so a config page can bind it, and the row stays two keys wide                                                                                                                                                                                                                                                                                                                                                                                                                  | ✅     |
| ADMIN-DESIGN-SYSTEM-SHARE-REGRESSION        | An operator publishes the design system, a stranger reads it, and revocation ends it                                                                                                                                                                                                                                                                                                                                                                                                                                                              | ✅     |
| ADMIN-DESIGN-SYSTEM-265                     | A read-only operator sees the live links with no mint and no revoke control (the writes her tier is refused), while an admin sees both                                                                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-DESIGN-SYSTEM-293                     | The share section's one sentence fits the reader's tier: an operator who can make changes reads that a share link can be revoked here, and a read-only operator reads instead that share links are created and revoked by an operator who can make changes. It never says both, and never promises a control she does not have                                                                                                                                                                                                                    | ✅     |
| ADMIN-DESIGN-SYSTEM-SHARE-VIEWER-REGRESSION | A read-only operator reads the live links without a mint or revoke control                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | [ ]    |
| ADMIN-DESIGN-SYSTEM-294                     | The share link's `.zip` serves the same bundle an admin downloads, file for file, to a reader with no account                                                                                                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| ADMIN-DESIGN-SYSTEM-295                     | Before the link exists, the mint disclosure names the downloadable bundle and its rendered component kit, beside the four prose categories                                                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| ADMIN-DESIGN-SYSTEM-296                     | A revoked or unknown token at the `.zip` gets the same 404 the reader page gives, with no word saying it once existed                                                                                                                                                                                                                                                                                                                                                                                                                             | ✅     |
| ADMIN-DESIGN-SYSTEM-297                     | No file of the shared zip carries an env value, an env name, a table row, the admin's identity or the token itself                                                                                                                                                                                                                                                                                                                                                                                                                                | ✅     |
| ADMIN-DESIGN-SYSTEM-310                     | The share link .zip never carries the pages, even when the admin zip is asked for them                                                                                                                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-DESIGN-SYSTEM-319                     | A link revoked from the panel leaves the active list at once, on the same page, while the other live links stay listed                                                                                                                                                                                                                                                                                                                                                                                                                            | ✅     |

### The share link also serves the bundle (`-294` to `-297`)

`/s/design-system/{token}.zip` serves the portable bundle — the same archive `GET /api/admin/design-system.zip` hands an admin (`US-ADMIN-DESIGN-SYSTEM-EXPORT`, `US-CLI-DESIGN-SYSTEM-BUNDLE`) — to the stranger holding the link. It hands over more than the reader page: token documents for both modes, the stylesheet and the rendered component kit beside the prose, as files the reader keeps. So the conditions the reader page was authorised under are re-asserted on the zip rather than inherited by assumption:

- **One bundle** (`-294`): file for file the admin's archive. A second builder for strangers would be a second design system.
- **Disclosure before the link exists** (`-295`): the mint dialog names the download and the kit, beside the four prose categories it names. An operator must not learn that a link serves an archive from a stranger who has it.
- **Revocation reaches the zip** (`-296`): a revoked token is refused at the `.zip` as at the page, with the same 404 an unknown token gets. Shares carry no expiry.
- **The same confidentiality bound** (`-297`): no env value or name, no table row, no admin identity, no token, in any file.

### The share link never carries the pages (`-310`)

ADR-022 A13 lets the admin bundle carry the app's pages on request, and not the share link: the share zip is the design system only — tokens, CSS, the kit and the brief — whatever the admin asks for on their own download. A page's structure names the tables, fields and roles its bindings and visibility rules reference, none of which reaches the public render, and a reader keeps an archive after its link is revoked. So the share `.zip` has no `pages/` entry and no page adapter, with or without `?pages=true`, and its manifest lists no file with the `page` role. `-294` holds: the share zip equals the admin zip as the admin downloads it by default.

### A refused revoke is said (`-043`)

The revoke action carries an `onError` toast whose `variant: 'error'` is load-bearing beyond the colour: the dismissal policy (`runtime/toast-duration.ts`) arms no timer for that variant, so a failure waits to be read, where a toast declaring no `duration` expires on the 5000 ms default. The config's `refetch` sits on the success slot only, so the panel keeps the link listed.

### The listing envelope and the Active-links panel (`-117`, `-124`)

`GET /api/admin/design-system/shares` answers `{ items, total }`, the shared envelope the console binds through `dataSource.system`, with `rowsKey` defaulting to `items`. The row is `{ id, createdAt }` and nothing else. The token is emitted once at mint and kept only as a SHA-256 digest, so no listing can carry the URL; `-117` pins that the response body carries no share URL and exactly those two keys.

The panel is named: the word **active** is the load-bearing half, because a revoked link leaves the list, and a list that never said it held only live ones cannot say that by disappearing. **The id tail and the creation date are all a reader can have**, and visit counts are not measured.

The share affordance sits on **For agents** (`/_admin/design-system/agents`) beside its three siblings: the DTCG JSON, the markdown brief, and the CLI. All four are the same act — handing this design system to someone who is not signed in to this instance — and `ADMIN-DESIGN-SYSTEM-054` asserts the four sit together.

### Implementation References

- **Storage**: the PostgreSQL definition beside `src/infrastructure/database/drizzle/schema/links.ts`, the SQLite mirror in `schema-sqlite/`, one migration folder per dialect, and the entry in `src/domain/models/app/tables/internal-tables.ts` with the expected list in its companion test.
- **Audit actions**: `design.share.created` / `design.share.revoked` in `ACTION_CATALOG` and `AUDIT_ACTIONS` (`src/domain/models/api/admin/audit-log/action-catalog.ts`), lowercase and dot-separated, no hyphens. `emitAuditEvent` **drops** an unregistered action with a warning rather than throwing.
- **Guards**: `src/presentation/api/middleware/admin-route-guards.ts`.

- **The projection is reused, not regrown.** `src/domain/models/api/admin/design-system/design-system.ts` is `.strict()` throughout precisely so a closed response object rejects a smuggled field. A second serializer for the anonymous path would be a second place to leak, unguarded by the closed contract.
- **Reserve `/s`** the way `links-validation.ts` reserves `/l` — unconditionally, language-prefix-aware, and called from **inside** the existing bundled filter (every additional top-level `Schema.check` pushes TypeScript's inference depth over the limit and collapses `App` to `never`).

### Not specified here

A **permanent public style guide at a stable path**. A3 declines it explicitly: an unlisted, revocable token is the entire distribution mechanism.

---

## Coverage Summary

| User Story                   | Title                                                | Spec Count | Status |
| ---------------------------- | ---------------------------------------------------- | ---------- | ------ |
| US-ADMIN-DESIGN-SYSTEM-SHARE | The Design System, Published Behind a Revocable Link | 16         | ✅     |
| **Total**                    |                                                      | **16**     |        |
