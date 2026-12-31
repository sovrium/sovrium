# ADR 022: Native Admin Dashboard as a Read-Only Operational Data Console (Config is Code-Only)

**Status**: Accepted. Amended by A1 to A14 below, by [ADR-041](./041-sovrium-cloud-fleet-systemd-per-app.md) (A10), by [ADR-092](./092-desktop-ai-chat-editor.md) (A6, A8) and by [ADR-273](./273-one-file-layout-and-changes-as-file-sets.md) (bound 4 of A12, A13 and A14: what an import writes to an `app.yaml` app goes to the files of the one layout, and nothing outside the configuration).
**Date**: 2026-06-21
**Decision Makers**: Founder
**Supersedes**: [ADR 021: Native Admin Dashboard as a Dogfooded System Config](./021-admin-dashboard-dogfooded-system-config.md) (the "dashboard = config editor" premise)
**Related**: [Monetization — Free Self-Host, Paid Hosting & Services (ADR-020)](./020-monetization-free-selfhost-paid-hosting.md), [Admin Dashboard Read-API Canonical Pattern (ADR-012)](./012-admin-dashboard-read-api.md), [MCP Server Custom Implementation (ADR-011)](./011-mcp-custom-implementation.md), [Cross-Island Event Bus (ADR-017)](./017-cross-island-event-bus.md), [VISION.md](../../vision/VISION.md), [LICENSE.md](../../../LICENSE.md)

---

## Amendments

### A1 (2026-08-14) — read-only config viewing is authorised (supersedes Alternative 3)

Founder decision, 2026-08-14. This is a **reversal, not a clarification**. Alternative 3 was weighed and rejected when this ADR was written; it is now adopted. Its original text stands below in [Alternatives Considered](#alternatives-considered) as the historical record and reads, verbatim:

> **Keep read-only config viewing in the dashboard (show config, never edit it)** — rejected for the pure-data-console scope. A config viewer (version/diff/preview surfaces) is observability of config, not of data; it pulls back the version-ledger surfaces this reversal removes. The dashboard is data-only; config is read in the operator's editor/git, not in `/_admin`.

**Where that reasoning fails.** It rejects a viewer by naming what a viewer supposedly drags in — "version/diff/preview surfaces" — and then rules on the prediction rather than on the thing. But version, diff and preview are not properties of _reading_ config; they are the apparatus of _authoring_ it. A diff requires two versions, and a second version exists only where something can be written. A preview is the rehearsal of a change nobody can make. Refusing the read because the editor's furniture might follow is refusing a category for the company it might keep. A1 keeps the ban on the furniture and lifts it from the read.

**The invariant, stated so it can be applied without re-deriving it.** Reading the running configuration is **observability**; mutating it is **authoring**. Observability of config _is_ operational data: it answers "what is this instance actually running", which is the same class of question the record surfaces answer about rows, and the operator needs it for the same reason — to diagnose the running system without guessing. Authoring stays code-only (D2) and, in its hosted visual/AI form, stays paid Sovrium Cloud ([ADR-020](./020-monetization-free-selfhost-paid-hosting.md) D3). Concretely and exhaustively, a surface authorised under A1 has **no edit affordance in the UI, no write endpoint, no draft, no version ledger, no history, no diff, and no preview or sandbox.** Each of those is authoring or authoring's apparatus. A surface that acquires any one of them has left this authorisation and needs its own decision.

**Not unprecedented — an existing pattern widened.** `GET /api/admin/config/version` already ships: it is registered at `src/presentation/api/admin/overview-routes.ts:309`, admin-guarded at `src/presentation/api/compose-api-routes.ts:528-529`, contracted in `src/domain/models/api/admin/config/version.ts`, and consumed by the operator sidebar at `src/presentation/islands/admin/sidebar/admin-sidebar-data.ts:59`. The dashboard has therefore been reading config reflection and rendering it to an admin since before this amendment — read-only, admin-only, and without ever pulling a ledger in behind it. A narrow config-reflection read endpoint is an **existing pattern being widened**, not a door being opened, and the shipped one is the evidence the predicted slide does not occur on its own.

**What A1 authorises — two surfaces, bounded.**

1. **App schema explorer** at `/_admin/schema`, backed by `GET /api/admin/config/schema` — the live `App` object the instance booted from, secrets redacted.
2. **Env config viewer** at `/_admin/env`, backed by `GET /api/admin/env` — the keys declared in `app.env[]` with an is-set status and masked values.

Both are admin-guarded on the D4 single guard (non-admin gets 404). The list is the authorisation, not an illustration of it: a third introspection surface is not covered by A1 and takes its own amendment.

**Redaction is a condition of the authorisation, not an implementation detail.** These endpoints reflect an object that legitimately contains credentials. **A config-reflection endpoint that leaks a secret is out of contract** — it is not a defective implementation of an authorised surface, it is an unauthorised surface. Values are redacted server-side, before serialisation; masking in the UI is not redaction, because the payload is the boundary an operator's browser, proxy, and error tracker all see.

**What A1 does not touch.** **D1 and D2 stand unamended.** D1's data-console framing and its enumerated refusals — no YAML/JSON/Form/AI editor, no draft → publish, no per-object Config tab, no version ledger or history, no sandbox preview, no config-change activity/drift/parity feed — survive in full; every item on that list is authoring-side and A1 authorises nothing on it. D2's "configuration is code-only" is untouched: config is still authored in `app.ts` / `app.yaml`, committed to git, validated at boot, and never mutated at runtime, and there is still no runtime config-mutation transport. A1 reverses exactly one rejected alternative and nothing else. Note also that D3's clause "reads live config only insofar as it renders the operational data surfaces" was a description of the surface set as it stood in 2026-06, not a ruling; A1 widens that set. D3's actual ruling — the dashboard never stages, validates, or publishes a config change — is unaffected.

**For a future agent holding a proposal.** Apply one test: **can the surface change what the instance runs?** If it can, it is authoring — a config _editor_ remains rejected here, exactly as it was before this amendment, and D2 is the ruling that refuses it. If it can only report what the instance already runs, it is observability — a config _viewer_ is authorised, within the two surfaces named above and under the redaction condition. Do not read A1 as softening the config-as-code posture; it draws the line in the place the original text left ambiguous, and it draws it tighter on the write side than the prose of Alternative 3 ever did.

### A2 (2026-08-25) — the Design System console is the third introspection surface (extends A1)

**Ratified 2026-08-26 by the founder.** A2 is in force: the five surfaces named below are authorised, bounded by the refusals this amendment enumerates. As with [A1](#a1-2026-08-14--read-only-config-viewing-is-authorised-supersedes-alternative-3), the enumeration is the authorisation — a further introspection surface takes its own amendment, which is what [A3](#a3-2026-08-26--the-specimen-bound-is-restated-for-real-components-and-one-public-share-surface-is-authorised-extends-a2) then does.

**Why this needs an amendment at all.** A1 authorised two surfaces and then closed the door behind them, in its own words: _"The list is the authorisation, not an illustration of it: a third introspection surface is not covered by A1 and takes its own amendment."_ That clause is not decoration. A1's authorisation works precisely **because** it is enumerated rather than stated as an abstract principle — a principle drifts under pressure from the next plausible surface, a list does not — and the price of that design is that every genuinely new surface has to come back and argue. This is the third surface, and this is that argument.

**It passes A1's test verbatim, and it is the easiest case A1 will ever be handed.** A1 leaves a future agent exactly one question: _can the surface change what the instance runs?_ A design-system console cannot. It reads `design.*` and `theme.*` out of the booted `App` object and renders them — as a page, as specimens, as two documents, as a CLI output. Nothing it exposes is a transport; there is no request body it accepts, because every surface below is a `GET`. It reports what the instance already runs, which is A1's definition of observability, and it is observability of exactly the operational kind: _"why does this button look like that on the deployed instance"_ is the same class of question as _"which env var did this instance actually resolve"_, and the operator needs it for the same reason — to diagnose the running system without guessing from the source they think they deployed.

**There is nothing here to redact — and that is the one claim in A2 that must be bounded rather than celebrated.** `/_admin/env` had to invent masking because env legitimately holds credentials; `/_admin/schema` had to invent server-side redaction for the same reason. The design system holds nothing of that kind. Colors, type scale, spacing, radii, component appearance, and the author's own written guidance are **already visible to every anonymous visitor of the running app** — the console shows an admin, assembled in one place, what a stranger can already reconstruct from a stylesheet and a screenshot. A1's redaction condition therefore has no work to do here. But **"nothing to redact" is a property of the projection, not a property of the console**, and it is the projection that must be constrained, explicitly, so that the property stays true:

- The generator reads **`design.*` and `theme.*` only**. It must never resolve an `env` value. `app.env[]` declares variable **names**, and A1 already owns that reflection under a masking condition; a design-system generator that read an env value would be re-implementing an A1 surface without A1's condition — which is the definition A1 gives of an unauthorised surface.
- No table data enters the projection or a specimen. Specimen content is fixture text the platform ships, not the operator's rows.

**What A2 authorises — five surfaces, one reflection.** They are the same projection wearing five costumes: a page, its specimens, two documents, and an offline command.

1. **Design System console** at `/_admin/design-system` — the console page, rendered in Sovrium's own admin chrome like every other `/_admin` surface.
2. **App-themed specimen pages** at `/_admin/design-system/preview/:section` — embedded by the console in `<iframe>`s, and rendered with the **operator's** theme rather than Sovrium's. Bounded below.
3. **`GET /api/admin/design-system.json`** — a W3C DTCG (v2025.10) token document: the same tokens the running instance compiled its CSS from, in the interchange format a designer's tooling reads.
4. **`GET /api/admin/design-system.md`** — an llms.txt-shaped markdown rendering of the same projection, so the operator can hand an AI agent strict, instance-accurate UI/UX guidelines instead of a description of them.
5. **`sovrium design-system [--output <file>] [--format md|json]`** — the same generator, offline. D2 already blesses this class explicitly: `sovrium schema` and `sovrium validate` are named there as **the** offline, file-based authoring aids, and this is a third one of the same shape — it reads a config file and emits a document, touching no running instance and no runtime state.

All five are admin-guarded on the D4 single guard: a non-admin gets **404**, not 403 (anti-enumeration, standing rule S1), and the CLI surface is offline and therefore outside that guard's concern by construction.

**The preview routes are the genuinely new shape, and they take their own bounds.** A1 contemplated JSON reflection rendered inside Sovrium's chrome. A preview route does something A1 never considered: it renders app-themed pages **inside the admin namespace**, deliberately shedding Sovrium's chrome so the operator sees their own design system at fidelity rather than as a swatch of it. Fidelity is the whole reason the surface exists — a color chip beside a real button are not the same evidence — so the answer is not to refuse the shape but to fence it:

- **Generated server-side from the operator's committed config.** No user-supplied markup reaches a specimen; there is no template, no HTML parameter, and no stored fragment.
- **No query parameter changes what is rendered**, with exactly one exception: `scheme=light|dark`, which selects between two renderings the committed config already fully determines. It is a lens on one config, not a variant of it.
- **No data from tables**, no record content, no env value, no session-derived content in a specimen.
- **The same D4 admin guard** as every other `/_admin` path — the preview namespace is not a public route that happens to sit under `/_admin`.
- **Never mounted outside `/_admin`.** A specimen page is an operator diagnostic, not a public style guide.

**What stays refused, said sharply because the neighbouring product line makes it tempting.** A live theme **editor** — the tweakcn shape: sliders, color pickers, a live-updating canvas, and a Save button — remains rejected, and A2 should make that refusal harder to argue around rather than easier. Everything a design-system console builds (a faithful preview, a token document, a section-by-section rendering) is three quarters of a theme editor's apparatus, which is exactly why the line must be drawn on the last quarter and drawn in ink. **D2 refuses it**: configuration is authored in `app.ts` / `app.yaml`, committed to git, validated at boot, never mutated at runtime, and there is no runtime config-mutation transport to add one to. **[ADR-020](./020-monetization-free-selfhost-paid-hosting.md) D3 locates the alternative**: the hosted visual/AI config-**editing** plane is Sovrium Cloud, paid, and deliberately absent from the self-hosted binary. Config-editing was relocated there, not deleted, and it must never re-enter the binary through a door marked "design". The console shows what the config produces; it never offers to change it. And note that the preview here is not the rehearsal A1 forbade — A1 banned previewing an **unsaved** config, the rehearsal of a change nobody can make; this renders the **committed** one, which is the only one that exists.

**Exhaustive bounds, in A1's own form.** A surface authorised under A2 has: **no edit affordance in the UI, no write endpoint, no draft, no version ledger, no history, no diff, no sandbox, no preview of unsaved config, no token editor, no color picker, and no export-then-reimport round trip.** The two export formats are one-way by design — `.json` and `.md` are artifacts an operator hands to a designer or an AI agent, never artifacts the instance reads back; an import path would be a config-mutation transport with a file-upload for a front door. Each item on that list is authoring or authoring's apparatus, and a surface that acquires any one of them has left this authorisation and needs its own decision. Repeating A1's closing move deliberately, because it is the mechanism and not a flourish: **the list of five surfaces above is the authorisation, not an illustration of it — a fourth introspection surface is not covered by A2 and takes its own amendment.**

**What A2 does not touch.** D1, D2, D3 and D4 stand unamended, and so does A1: its two surfaces, its redaction condition, and its test are all untouched, and A2 is an extension of that authorisation rather than a re-opening of it. The `design.{principles, voice, colorRoles, components}` block the console projects from is **not authorised by A2, and does not need to be** — it is ordinary config surface, authored in a file and validated at boot exactly like `tables` or `pages`, and its shape belongs to the schema owners under D2, not to this ADR to grant. One naming question travels with it and is flagged here rather than settled: today's top-level `theme` and a prospective `design.theme` are the same data under two spellings, and relocating it is a schema decision with a migration cost, not an ADR-022 decision.

**Contradiction check.** Nothing in the body of this ADR contradicts A2. The nearest friction is D3's clause that the dashboard _"reads live config only insofar as it renders the operational data surfaces"_ — and A1 already recorded that this clause was a **description** of the surface set as it stood in 2026-06 rather than a ruling, then widened the set. A2 widens the same set again on the same footing. D3's actual ruling — the dashboard never stages, validates, or publishes a config change — is unaffected, since none of the five surfaces stages, validates, or publishes anything. D1's enumerated refusals are likewise untouched: every item on that list (editor, draft → publish, per-object Config tab, version ledger, sandbox preview, drift/parity feed) is authoring-side, and A2 authorises nothing on it. Related design context, not amended by this: [ADR-024](./024-restraint-as-the-design-default.md), whose D2 makes the shipped default _"the opinion every downstream Sovrium app inherits"_ — which is the substantive argument for letting an operator **see** the design system their instance actually inherited.

### A3 (2026-08-26) — the specimen bound is restated for real components, and one public share surface is authorised (extends A2)

**Ratified 2026-08-26 by the founder, together with [A2](#a2-2026-08-25--the-design-system-console-is-the-third-introspection-surface-extends-a1).** The two were signed in one act, which is the only coherent way to sign them: A3 extends A2, so ratifying A3 alone would authorise a public reader for a surface that did not exist. A3 is in force — the specimen bound below is restated as written, and the one share surface it names is authorised under the conditions it enumerates. As with A1 and A2, the enumeration is the authorisation; a further surface takes its own amendment.

**A3 stands on A2, which is why the two were ratified in one act.** This is a dependency, not a detail. A3 extends A2's authorisation — it restates a bound A2 established and adds a surface to A2's list of five. Had A2 never been ratified there would have been nothing for A3 to extend: the five surfaces would be uncovered, which A2's own status paragraph says is to say refused, and a share link to a refused console is a link to nothing. That is why ratifying A3 alone was never an option, and why both carry the same date.

One fact from the drafting window is kept rather than tidied away, because tidying it away is how the next one goes unnoticed: **A2's surfaces shipped in code ahead of its ratification.** `/_admin/design-system`, its preview routes, both exports and the CLI command were all merged while A2 still read _"DRAFTED AND NOT RATIFIED"_, and their spec headers said so. Implementation running ahead of authorisation is a thing to notice, not a thing to launder — it made ratification more urgent, and it was emphatically not evidence that ratification had happened. The gate notes were corrected only when the signature was actually given.

A second fact closes cleanly: the one question A2 flagged and declined to settle — top-level `theme` versus `design.theme` — was settled where A2 said it belonged, in the schema layer. `src/domain/models/app/design-normalization.ts` makes the alias real and marks the top-level spelling deprecated. A2 was right to refuse it, and A3 does not re-open it.

**Why this needs an amendment at all — twice over.** A2 closed with A1's move: _"the list of five surfaces above is the authorisation, not an illustration of it — a fourth introspection surface is not covered by A2 and takes its own amendment."_ Part 2 below is that fourth surface. Part 1 is a different and rarer thing: not a new surface but a **restatement of a bound A2 already drew**, in a direction that admits inputs the current assertion forbids. A bound that moves under implementation pressure is not a bound, so it moves here, in the open, with the reasoning attached — or it does not move at all.

---

#### Part 1 — the specimen bound means "no control that writes", not "no `<input>`"

**What is actually shipped, stated precisely, because the loose version of it has been repeated.** `ADMIN-DESIGN-SYSTEM-003` (`specs/admin/console/design-system/`) asserts three absences on the **console page** — `getByRole('textbox')` to zero, `locator('form')` to zero, and a save/set/apply/edit/update/reset/publish button to zero — and then, **inside** each preview frame, asserts only `locator('form')` to zero. The zero-textbox clause is a console-page assertion, not a preview-frame one; the `@regression` restatement (`console.spec.ts:528`) drops the frame loop entirely. Anyone reasoning about this bound should reason about what it says rather than what it is remembered as.

**Why it was a faithful reading, and why it stops being one.** The bound has held **by construction** rather than by enforcement. Specimens are hand-composed from four primitives — `container`, `text`, `card`, `divider` — and `src/application/use-cases/admin/dashboard-surfaces/design-system-specimen-sections.ts:486` says so in terms: _"Deliberately composed from `container` / `text` / `card` / `divider` ONLY. No form, no input: this is a rendered specimen, not a live editor, and A2 authorises it only while that stays true."_ The same file notes that `ui-kit` _"reads no config at all"_ and is titled "Tokens in use" precisely because it is not a component catalogue. When the whole content of a preview is four inert primitives, "zero forms" and "no control that writes" are the same assertion, and the cheaper one is the sensible one to write.

> **Status note (2026-09-10) — both figures in the next paragraph are superseded; the argument is not.**
> The paragraph is left verbatim as the dated record of what was true when A3 was
> signed. Measured today, the public catalogue is **87 component-types in 12
> categories** (`catalogedTypesOf` over `CATALOG_COMPONENT_CATEGORIES` in
> `src/domain/models/app/pages/components/component-types/catalog.ts`) and **49
> field-types in 9 categories** — so the field count still holds and the component
> count does not. And "none is previewable today" has been overtaken by the very
> work this paragraph argued for: the console now draws **74 of the 87** through the
> real renderer, with the remaining **13** named on their own card together with the
> reason they are not drawn — `catalogSpecimenComponent(type)` returns a component
> for the 74, `catalogSpecimenRefusal(type)` a stated refusal for the 13, and no type
> falls through both. Only one of those 13 is refused by `EXCLUDED_TYPES` (`form`,
> for A3 clause 2's no-write-path bound); the other twelve carry their own reason.
> **Do not re-derive a count from this note either** — it has moved four times in a
> month. Count it from the catalogue.

The component library changes that, and changes it deliberately. Sovrium ships **89 component-types and 49 field-types**, each with an opinionated pre-styled default; none is previewable today. Rendering them through the **real renderer** is the point — the alternative, already tried in the spec fixtures, is a `container`+`text` painted to _look_ like a rating widget, and **a design system that documents something the app does not render is worse than no design system**, because it is confidently wrong in the one place an operator goes to stop guessing. A real `select`, a real `date-picker`, a real `input` cannot exist under a bound that counts inputs.

**The argument, and it is about the proxy rather than about the bound.** A2's bound means **"no control that mutates configuration"**. It never meant "no `<input>` element anywhere" — the prohibited thing is the tweakcn shape A2 named and refused: sliders, pickers, a live canvas, and a Save button. A rendered specimen input submits nowhere, is wired to nothing, and changes nothing; it is a picture of a control that happens to be made of the real control, which is the only way a picture of a control can be accurate. Counting textboxes was a **proxy** for the real property, chosen when the proxy and the property were coextensive. Phase 3 separates them. When a proxy stops tracking what it proxies, keeping it does not preserve the bound — it preserves the _measurement_ while the bound goes unmeasured.

**The replacement is strictly stronger, and that is the whole point of restating it here rather than quietly relaxing the spec.** A surface authorised under A2's preview clause, as restated by A3, must satisfy all three:

1. **No `form[action]`** anywhere in a preview frame. A specimen form element, if a specimen ever needs one, carries no action and no submit path.
2. **No submit / save / apply / publish / edit / update / reset control** — the existing accessible-name assertion, unchanged and still enforced, now the _weakest_ of the three rather than the strongest.
3. **No request that could write leaves a preview frame.** Concretely: the frame issues **no non-`GET` request at all**, and **no cross-origin request at all**; the only traffic it may generate is same-origin `GET`s for its own document, stylesheet, fonts, images and island chunks.

Clause 3 is the substantive one and the reason this is a tightening rather than a loosening. It catches what a textbox count never could — an island that `POST`s on mount, a hydration path that phones home, a component whose default wiring assumes the ordinary page it usually sits on. None of those has a textbox; all of them are the thing A2 was actually protecting against. **This narrows the authorised surface. It does not widen it.** The bound now covers behaviour, where before it covered markup, and behaviour is where a config-mutation transport would actually live.

Two conditions ride with clause 3, because a bound that cannot fail is not a bound:

- **It must be a recording spy, not an inherited safety net.** `specs/fixtures.ts:215-239` already aborts every non-localhost request in the `page` fixture — but it _aborts_ rather than _records_, so an escaping request dies as a dead resource and the test stays green. The assertion must collect requests and assert on the collection, the way `ADMIN-FOOTPRINT-OVERVIEW-006` (`specs/footprint/overview.spec.ts:627`) already does for outbound hosts. And it must be same-origin-aware: the dangerous request in this surface is a same-origin `POST`, which the hermetic guard does not touch.
- **It lands in the same change-set as the first real-component specimen, never after.** The restated bound is the condition under which real components are authorised; shipping the components first and the assertion later runs the surface unbounded for the length of the gap.

**Where this leaves the server side.** Unchanged and already stronger than its client-side twin: `API-ADMIN-DESIGN-SYSTEM-009` (`specs/admin/design-system/export.spec.ts:416`) loops `POST`/`PUT`/`PATCH` over both export paths and asserts the **absence of a write route**, with a `200` `GET` positive control beside it. A3 makes the preview frames assert the client-side half of the same property. The two halves together are what "no write endpoint" means; A2 asserted one of them.

---

#### Part 2 — one public, anonymous share surface, and its confidentiality condition

Every surface A1 and A2 authorise sits behind the D4 guard: `requireAdminTier` (`src/presentation/api/middleware/auth.ts`) returns **404** for a missing session and **404** for an authenticated non-admin. A3 authorises the **first anonymous surface in this ADR's history**, and the case for it is the case a design system exists to serve. A charter's audience is _"team members, collaborators, and external partners"_ — designers, agencies, client stakeholders — people who will never have a login on this instance and should never be given one. Today they get a 404 from exactly the artifact written for them. The operator mints a revocable, unlisted link; the reader sees the design system; nobody gets an account.

**What A3 authorises — one surface, one projection, one verb.**

6. **`GET /s/design-system/{token}`** — an anonymous, unlisted, revocable reader over the same projection A2 authorised, plus the mint / revoke affordances in `/_admin/design-system` and their `/api/admin/*` endpoints, which are admin-guarded like every other A1/A2 surface.

**The shape is what makes it legal, and each constraint is load-bearing rather than decorative.**

- **A platform route with a database lookup — never a `pages[]` entry, and never a runtime write to `pages[].access`.** This is exactly the shape [DEC-084](../../user-stories/decisions.md) D1 authorised for `/l/{slug}`: _"`/l/{slug}` is ONE route with a database lookup, structurally identical to `/api/tables/:t/records/:id`. Minting a row makes a URL resolve; it does not add, remove or redefine a route."_ `/l/:token` is registered unconditionally by `chainLinkRoutes` in `src/presentation/api/links/routes.ts`, and `/s/` is currently unused anywhere in the repository. (This cited `route-setup/link-routes.ts:338` until W5c split that file four ways into the `links` slug. The line number went with the path rather than being re-derived: a line citation in an ADR rots on the next edit to the file, and the function name does not.)
- **Minting a token is creating a record**, which D1's cut line already permits in terms: _"Data CRUD is in scope; config mutation is out of scope."_ Nothing about the configuration document changes. Revocation is a delete or a `revoked_at`, matching the shape already shipped.
- **It is structurally simpler than its own precedent.** `/l/{slug}` resolves config-first and consults the database only on a miss (`resolveDeclaredOrStored` in `links/link-gate.ts`), which is why DEC-084 D2 needed a whole clause reserving config-declared slugs against shadowing. There is no `design.shares[]` and there must not be one: the share namespace is database-only, so there is no config namespace to shadow and no precedence rule to get wrong.

**Why the naive alternative is refused, in four independent ways.** Writing `pages[].access` at runtime is forbidden outright by **D2** — there is no runtime config-mutation transport, and adding one for a share toggle would be adding one. Beyond that prohibition, config `access` is read by build-time consumers that an overlay would be blind to:

- `getPublicPagePaths` (`src/domain/models/app/pages/public-pages.ts:41`, via `isPublicPage`) feeds static emission (`static-language-generators.ts:90,173`) and the search index (`src/index.ts:207,283`). It is the one filter both read, pinned by `US-PAGES-PUBLIC-SEARCH-008`.
- `page-cacheability` (`src/domain/models/app/pages/page-cacheability.ts:66,101`) trips a page out of static caching on any non-public `access`.
- `check-brand-zone-drift`'s `classifyAccess` (`scripts/drift/check-brand-zone-drift.ts:251`) is fail-closed — an unrecognised `access` shape reads as `gated` — and it is an **unskippable** gate whose `PUBLIC_BUDGET_ZONES` lock (`:132`, applied `:547`) would flag the divergence.

**The sitemap is not a fourth consumer.** `src/domain/models/app/pages/sitemap-builder.ts:58` filters on `meta.noindex`, a `noindex` robots directive, the `/_` prefix and `sitemap !== false`, and reads `access` nowhere — the live route hands it the unfiltered page list (`page-routes.ts:319`). It is relevant here for another reason: because it walks `pages[]` only, a platform route is **out of the sitemap by construction**, which is precisely the property an _unlisted_ share link needs.

**And the polarity is wrong.** Every operational overlay Sovrium has shipped is **restrictive-only**, and DEC-084 D3 states that asymmetry as deliberate: _"the overlay may only ever be MORE restrictive than config."_ `system.automation_pauses` and a link's `disabled_at` can each only make something less available. A publish toggle is **permissive** — it would be the first overlay in the codebase that grants access the file did not. That has no precedent, and A3 declines to create one. The platform route sidesteps every one of these by construction: it is out of `getPublicPagePaths`, out of page-cacheability, out of the sitemap, and out of the zone check, whose scope note says so verbatim — _"the route set is `pages[].path` ∪ `forms[].path` ∪ `redirects[].from` — API routes, bucket routes and the `/_admin` console are the platform's, not the app's"_ (`check-brand-zone-drift.ts:151`).

**The confidentiality condition — and A2's argument does not survive the move intact.** This is the part that must not be waved through. A2 could say _"there is nothing here to redact"_ and rest it on a specific claim: the design system is _"already visible to every anonymous visitor of the running app… what a stranger can already reconstruct from a stylesheet and a screenshot."_ That claim is **true of the tokens and false of the prose.** Only `theme` is mirrored onto the public render path; `src/domain/models/app/design-normalization.ts:51` records that the other four `design` keys — `principles`, `voice`, `colorRoles`, `components` — are not, and they reach no anonymous visitor of the running app. They ride in the projection's `$extensions` block (`src/domain/models/api/admin/design-system/design-system.ts:239`), and they are the operator's own internal authoring guidance: convictions, tone instructions per situation, and per-component `dont` entries whose schema calls them _"the misuse to refuse"_. A stranger cannot reconstruct any of that from a screenshot. So A2's justification covers half this projection under anonymous access, and the half that lapses must be **decided**, not inherited.

A3 decides it, and decides to include the prose — because guidance is the half of a charter that is worth sending to an agency, and a share that emitted swatches without the rules for using them would be the value-free half of the artifact. But it is included **as a publication**, with the operator's informed act as the thing that makes it legitimate. Hence the condition: **the mint affordance must state, before the link exists, that the share publishes the design principles, voice and tone guidance, colour roles and per-component usage rules — not only the visual tokens.** An operator who authored `dont` entries as private notes to their own team must not learn they were public from a stranger quoting them back. Naming the exposure at mint time is what converts a leak into a choice.

The rest of the projection stays out, and this is a **condition of the authorisation exactly as redaction was for A1**, in A1's own words: a share reader that emits an env value or a table row **is not a defective implementation of an authorised surface — it is an unauthorised surface.**

- **`design.*` and `theme.*` only.** Never an `env` value (that is an A1 surface with an A1 masking condition, and re-implementing it here without that condition is A1's definition of unauthorised), and never table data, record content, or session-derived content.
- **The share reader reuses the A2 projection; it does not grow its own.** The contract at `src/domain/models/api/admin/design-system/design-system.ts` is `.strict()` throughout precisely so a closed response object rejects a smuggled field. A second serializer for the anonymous path would be a second place to leak, and the closed contract would not be guarding it.
- **The token is high-entropy, stored only as a digest, returned in plaintext exactly once, and never logged** — the pattern `src/application/use-cases/auth/bootstrap-token.ts` established and justified. It must never appear in a `GET` response, an error payload, or a log line.
- **A revoked, expired, or unknown token returns 404, never 403** (anti-enumeration, standing rule S1 — the same posture the D4 guard takes), and the body must not confirm that a token ever existed.
- **`system.design_system_shares` is registered in `src/domain/models/app/tables/internal-tables.ts` with the digest column denylisted.** That registry exposes every `system.*` table read-only over MCP when `MCP_EXPOSE_INTERNALS=true`; an unregistered table breaks the companion test, and a registered one without a denylist hands the hash to an MCP client.
- **`/s/` is reserved against `pages[]`, `forms[]` and `redirects[]`** the way `/l/` already is (`src/domain/models/app/links/links-validation.ts:46`). An operator page at `/s/...` that silently shadows or is shadowed by the share reader is the collision class that reservation exists to prevent.
- **Mint and revoke are audited**, following the `link.created` / `link.deleted` precedent in `src/domain/models/api/admin/audit-log/action-catalog.ts:219`. Publishing to the anonymous internet is at least as consequential as minting a redirect.

**What stays refused.** The share reader is a **reader**: no comment, no annotation, no feedback control, no upload, no account creation, no analytics identifying the reader beyond what the platform already records for any page view. It carries no edit affordance, and it does not become a public style guide mounted at a stable path — an unlisted, revocable token is the entire distribution mechanism, and a permanent public URL is a different decision. Everything A2 refused stays refused, and a live theme editor stays refused most of all: A3 hands the design system a bigger audience, which makes the Save button more tempting, not less. **D2 forbids it and [ADR-020](./020-monetization-free-selfhost-paid-hosting.md) D3 locates the paid alternative.**

**Exhaustive bounds, in A1's and A2's form.** A surface authorised under A3 has: **no edit affordance in the UI, no write endpoint on the reader, no draft, no version ledger, no history, no diff, no sandbox, no preview of unsaved config, no token editor, no color picker, no export-then-reimport round trip, no permissive overlay on `pages[].access`, no runtime write to the booted `App`, no config-declared share namespace, no env value, no table data, and no reader-supplied content of any kind.** Each item is authoring, authoring's apparatus, or the confidentiality condition. A surface that acquires any one of them has left this authorisation and needs its own decision. And repeating the mechanism deliberately for the third time, because it is the mechanism and not a flourish: **the surfaces enumerated in A1, A2 and A3 are the authorisation, not an illustration of it — a seventh surface is not covered by A3 and takes its own amendment.**

**What A3 does not touch.** D1, D2, D3 and D4 stand unamended; so do A1 and A2, except that A2's preview clause is restated by Part 1 in the strictly-narrowing direction set out there, and A2's list of five grows by exactly one. D2 in particular is untouched and is the ruling Part 2 leans on: configuration is still authored in `app.ts` / `app.yaml`, committed to git, validated at boot, never mutated at runtime, and there is still no runtime config-mutation transport. The `system.design_system_shares` table, the `design.logo` / `design.imagery` / `design.typeScale` schema additions the component library needs, and the storage rule for logo and imagery assets are all **ordinary schema and data-model decisions belonging to the schema owners under D2** — A3 neither grants nor withholds them.

**Contradiction check.** Nothing in the body of this ADR contradicts A3. D1 authorises data CRUD by name, which is what minting and revoking a share record are. D2 is not merely compatible with Part 2 but is its argument. D3's ruling — the dashboard never stages, validates, or publishes a config change — is unaffected: a share publishes a _rendering_, not a config change, and "publish" in D1's refused list means `draft → publish` of configuration, an entirely different verb from publishing a read-only document. D4's single admin guard is unweakened; the share reader is not an `/_admin` path that skips the guard, it is a separate platform route whose _entire_ access control is possession of an unlisted, revocable, high-entropy token, and every admin path around it — mint, revoke, the console — stays behind `requireAdminTier`. The nearest genuine friction is the one A1 and A2 both already named: D3's clause that the dashboard _"reads live config only insofar as it renders the operational data surfaces"_ was a description of the 2026-06 surface set rather than a ruling, and A3 widens that set on the same footing its two predecessors did.

### A4 (2026-09-06) — the console becomes a config app embedded in the binary (extends D3)

Founder decision, ratified 2026-09-06 and specified in full by
[ADR-033](./033-apps-admin-first-class-embedded-app.md). This amendment records what it does
and — more importantly — what it does **not** do to D1, D2 and D4.

**What changes.** The dashboard stops being synthesised per request by TypeScript builders under
`src/application/use-cases/admin/dashboard-surfaces/` and becomes **`src/admin/`**: an `app.ts` and
a `config/` tree, authored in exactly the declarative surface an operator
authors. It is compiled into the binary as a build-time preset
(`bun run build:admin-preset` → `src/infrastructure/assets/embedded-admin-preset.generated.ts`)
and mounted by default, so it is versioned WITH the binary rather than copied into a project.

**D3 is EXTENDED, not amended.** D3 said the dashboard is platform-owned and auto-mounted at
`/_admin`. It still is, and now says more precisely how: the `admin` key is a plain boolean —
absent or `admin: true` serves the console at the fixed base `/_admin`, `admin: false` serves it
nowhere — and `SOVRIUM_ADMIN=off` unplugs it at the environment level. Every intra-app path in
`src/admin/config/` is MOUNT-RELATIVE (`/login`, never `/_admin/login`), because the console is
still MOUNTED rather than routed absolutely. The console's ownership is unchanged; only its
authoring medium is.

> **Corrected 2026-09-07 — the multi-mount surface this paragraph described was removed before it
> was ever released.** The clause above read that `admin: { mounts: [...] }` "serves it at more
> than one path" and that mount-relative paths existed "so one config serves every mount"; the D4
> restatement below said the mount is guarded "at every path it serves". `admin.mounts[]` and its
> per-mount `translations` overrides landed on 2026-09-05 — AFTER the v0.24.0 tag of 2026-09-01 —
> and were deleted before any release accepted them, so no released binary ever parsed them and no
> operator config can name them. The `admin` key selects WHETHER the console is served, never where
> or in how many places. The founder ruling and the reasoning are in the D3 amendment of the same
> date in [ADR-033](./033-apps-admin-first-class-embedded-app.md). Mount-relative paths are
> unaffected: what was removed is the operator's ability to DECLARE mounts, not the mount primitive
> itself.

**D1, D2 and D4 stand unamended, and the last one is the point.** The console being written as a
config does **not** make config editable — that would be the exact inversion of D2, and the
temptation is now structural rather than hypothetical, because the console demonstrably IS a
config file. So the ruling is stated as a clause meant to be quoted verbatim rather than
re-derived:

> **L'opérateur n'édite pas la config admin ; il n'édite que son `design`. Toute autre
> modification est du code, donc du fork.**
>
> _The operator does not edit the admin config; they edit only their own `design`. Any other
> modification is code, and therefore a fork._

Concretely: only the `design` key of the operator's own config cascades into the console —
colours, spacing, typography. Page structure, routes and the admin backend are untouchable, the
Sovrium branded default applies wherever the operator configured nothing, and there is still no
runtime config-mutation transport of any kind. D4's single admin guard is unweakened; the mount
is guarded exactly as `/_admin` was.

**For a future agent holding a proposal.** A1's test is unchanged and still governs: _can the
surface change what the instance runs?_ A4 adds a second, narrower one for this class —
_is the operator editing THEIR config, or SOVRIUM'S?_ Editing their own `design` is the whole
authorised surface. Anything that would have them edit `src/admin/**` on a running instance is
a fork, and the clause above is the answer.

### A5 (2026-09-06) — the cascade A4 ruled acquires a runtime, and its enumeration widens (clarifies A4)

A4 said the operator's `design` cascades into the console; this amendment gives that ruling its
runtime. Founder ruling, 2026-09-06: **the console is PREBUILT, `admin: false` disables it so an
operator can build their own, and its default design system can be 100% overridden but never
removed.** [`DEC-126`](../../user-stories/decisions.md) specifies the cascade; the runtime landed
with it.

**A4's enumeration was narrower than the ruling.** It reads "colours, spacing, typography"; what
cascades is seven `design` key families — `theme`, `typeScale`, `density`, `components`, `ramps`,
`scales`, `colorRoles`. Five do NOT, each for a reason of its own: `zones` is a route map whose
patterns name the OPERATOR's routes and match no console path; `logo` is identity, and the console
is Sovrium's; `voice`, `principles` and `imagery` are authoring guidance for the operator's own
surfaces. Read the table in `DEC-126` rather than either enumeration in prose — this one will rot
too.

_Note 2026-11-09, closed 2026-11-29._ ADR-045 A4 narrowed the cascade on 2026-11-09: the console
carried its own scale, and the operator's size families stopped at it. [ADR-045 A5](./045-shadcn-as-the-design-system.md#a5-2026-11-29--d122-restored-and-the-engine-text-ladder-moves-to-the-tailwind-defaults-supersedes-a4)
(DEC-1689) withdrew A4 on 2026-11-29, so every family cascades again, sizes included. The live
list of cascading keys is `CASCADING_DESIGN_KEYS` in
`src/domain/models/app/design/console-design-cascade.ts`.

**"Wherever the operator configured nothing" is a per-TOKEN guarantee, not an object merge.**
`buildDefaultLayer` emits the reference token layer into every stylesheet before anything authored,
so an undeclared token resolves to Sovrium's value in the console exactly as on an operator page.
That is why a cascading key is taken WHOLE and never deep-merged.

**Nothing in A4's ruling is weakened, and one thing is strengthened.** D2's no-runtime-config-editing
stands: this is a read-only composition of two already-decoded configs at boot, with no new
endpoint, no new write path and no new affordance. D4's single admin guard is untouched. The clause
A4 asks to be quoted verbatim — _the operator does not edit the admin config; they edit only their
own `design`_ — is now enforced by construction rather than by the console simply ignoring them.
And the operator still cannot DEGRADE the console: `componentFloorFor` replays each recipe's own
accessibility block after the operator's classes, so a `design.components` block that drops
Sovrium's recipe outright still cannot remove the keyboard affordance.

### A6 (2026-09-16) — the decisions register and the boot ledger (extends A1)

**RATIFIED 2026-09-16.** The line the founder signed (drafted blank on 2026-09-16, dated the same day):

> **Ratified 2026-09-16 by the founder.** A6 is in force: the two surfaces named below are
> authorised, bounded by the refusals this amendment enumerates.

> **Extended 2026-12-15 by [ADR-092](./092-desktop-ai-chat-editor.md).** The same bounds authorise
> two more registers of what the app knows: the **glossary** (the business terms a person defined
> in conversation, from a root `glossary:` key) and the **rules** (the table rules the config
> declares). Both are **read-only**, rendered from the running config like the decisions register:
> no edit affordance, no write endpoint, no draft. A term or a rule changes only through the config
> file, written by the desktop chat editor's operations or by hand.

Until that line carries a date, A6 is **not** in force, and — reading A6's own status the way
[A2](#a2-2026-08-25--the-design-system-console-is-the-third-introspection-surface-extends-a1) said
its unratified status was to be read — a surface not covered is a surface refused. Neither
`/_admin/decisions` nor the boot ledger may ship ahead of the signature. [A3](#a3-2026-08-26--the-specimen-bound-is-restated-for-real-components-and-one-public-share-surface-is-authorised-extends-a2)
kept one fact from its own drafting window rather than tidying it away — _"A2's surfaces shipped in
code ahead of its ratification… Implementation running ahead of authorisation is a thing to notice,
not a thing to launder"_ — and it kept it so the next amendment would not repeat it. This is the
next amendment. The gate notes on every spec for these two surfaces say PROPOSED until the line
above is signed, and they are corrected when the signature is actually given, not when it is
expected.

**One amendment for two surfaces, and that is a deliberate choice rather than a filing convenience.**
The founder's default was one signature covering both, on the A2+A3 precedent. The precedent fits
for the reason A3 gave — _"A3 extends A2, so ratifying A3 alone would authorise a public reader for
a surface that did not exist"_ — but it fits less tightly here, and the difference is worth stating
so nobody later reads a dependency that is not there. The decisions register and the boot ledger are
**independent**: either could be ratified without the other and neither would be left pointing at
nothing. What binds them is not dependency but argument. Both are config introspection, both are
read-only, and both are handed the same question A1 left for a future agent. Signing them apart
would invite the second one to be argued twice, once on its merits and once against a freshly-moved
line. They are signed together because they are decided together.

---

#### Part 1 — the decisions register, and the retirement of the Schema page

**What is new is a route and a shaping, not a reflection.** `app.decisions[]` is a new array in the
operator's own config — architecture decision records the app's author writes in `app.ts` beside
`tables` and `pages`: `id`, `title`, `status` (`accepted` | `proposed` | `superseded`), `date`,
`deciders`, `context`, `decision`, `consequences`, `touches[]`, and `supersedes` / `supersededBy`.
It is authored in a file, committed to git, decoded at boot and never mutated at runtime, exactly
like every other config family under D2. Which means it is **already inside the object A1 authorised
surface 1 to reflect**. `GET /api/admin/config/schema` returns the live `App`; the day
`app.decisions[]` exists in the schema, that endpoint returns it, with no amendment and no new
decision, because A1 authorised the reflection of the config object rather than an enumeration of
its keys. A decisions register is therefore the mildest thing this ADR has been asked to authorise
since A1 itself: it exposes **nothing an admin cannot already read** at surface 1, and adds a route
that renders one slice of it legibly.

That is also precisely why it still needs an amendment. A1's authorisation is a list of surfaces,
not a licence to render the reflected object anywhere: _"The list is the authorisation, not an
illustration of it: a third introspection surface is not covered by A1 and takes its own
amendment."_ A new path under `/_admin` is a new surface even when the bytes behind it were already
reachable, because the enumeration is the mechanism and an enumeration that bends to "but the data
was already available" stops being one.

**It passes A1's test, and there is nothing here to redact.** Can the surface change what the
instance runs? No: `GET /api/admin/decisions` accepts no body, the page offers no control, and a
decision record is prose about a choice already made, in a file the operator already deployed. A
record whose `status` reads `proposed` describes a proposal the app's author is weighing in their
own editor — it is not a draft of anything the console could publish, and there is no transport by
which the console could move it to `accepted`. Changing a status is changing `app.ts` and
redeploying, which is D2's channel and the only one.

On redaction: A2 could say there was nothing to redact and had to bound that claim carefully,
because it was a claim about a _projection_. Here the claim is structural and needs less defending —
the surface is admin-guarded on D4 like every A1/A2 surface, a non-admin gets **404**, and an admin
already has surface 1. But one condition rides along, in the form A3 gave it: **the endpoint reuses
A1's redactor and does not grow its own.** `redactSecretsForApp` (`src/application/use-cases/automations/redact-secrets.ts`,
contracted at `src/domain/models/api/admin/config/schema.ts`) is what makes surface 1 safe; a
decisions endpoint that serialised its slice of the `App` through a bespoke path would be a second
place to leak and the first one's guarantees would not be guarding it. `context` and `consequences`
are free prose an author may have written a hostname or a credential into; passing the slice through
the same redactor is not belt-and-braces, it is the condition under which "nothing to redact" stays
true.

**One disambiguation, because this ADR lives in the confusion it creates.** `app.decisions[]` holds
the **operator's** architecture decisions about **their** app. It has nothing to do with
`docs/architecture/decisions/` — this file — nor with `docs/user-stories/decisions.md`, both of
which are Sovrium's own registers, authored by Sovrium, shipped nowhere. The console renders the
operator's; it does not render, index, or expose Sovrium's.

**What A6 authorises here — one surface.**

7. **Decisions register** at `/_admin/decisions`, backed by `GET /api/admin/decisions` — the
   `app.decisions[]` array the instance booted with, plus its status counts, and a per-record detail
   read on the same page via a query parameter. Admin-guarded on the D4 single guard; non-admin
   **404**.

**And the Schema page is retired by the same decision — the page, not the reflection.** A1 named
`/_admin/schema` as its first surface. The Schema page under
`src/admin/config/pages/` that declared `path: '/schema'` is deleted and the route 404s. This is
**not a withdrawal of A1's authorisation**, and reading it as one would be a material error:
`GET /api/admin/config/schema` is untouched, still
declared as an admin read in `src/application/use-cases/admin/config-read-operations.ts` beside `/api/admin/env`,
still redacted server-side, still the thing every argument above leans on. What retires is one
rendering of it; the configuration-as-booted body re-homes to the boot ledger's head view
(`Changelog › <current>`), where it sits beside the boot that produced it instead of floating free
of any. A1's surface 1 is **relocated, not revoked** — the authorisation persists at the endpoint,
which is where A1 put it.

---

#### Part 2 — the boot ledger, and the clause it has to get past

**What it is.** One row per server start whose `app.version` or config hash differs from the
previous row, carrying: the app version, the engine version, both hashes, the boot time, the engine
migration folders applied at that boot, the app-table DDL the engine derived from `tables`, and a
**redacted** snapshot of the config that booted — from which the row's **diff against the previous
row** is rendered. Read at `/_admin/changelog`, backed by `GET /api/admin/releases` and a per-release
read.

**The clause.** D1 refuses, by name, _"no version ledger/history"_. A1 restates it in its exhaustive
bounds — _"no draft, no version ledger, no history, no diff, and no preview or sandbox"_ — and A2
and A3 each restate it again. A ledger with a diff is, on its face, three refused things at once,
and an amendment that waved that away by noticing the surface is read-only would be doing exactly
what A1 warned against when it said a principle drifts under pressure from the next plausible
surface. So the clause is met head-on.

**Read what company the clause keeps.** D1's list runs: _"no YAML/JSON/Form/AI editor, no draft →
publish, no per-object Config tab, no version ledger/history, no sandbox preview, and no
config-change activity/drift/parity feed."_ Every other item is a named component of the ADR-021
draft→publish machine, and the Context section of this ADR says what the ledger in that machine was:
_"a runtime draft → validate → preview → publish version ledger"_ — the store of **candidate**
configs that MCP and `/api/admin/schema/*` wrote into. "Version ledger" in D1 is a term of art
inherited from ADR-021, and its referent is the draft store. A boot ledger holds no candidate. There
is no version in it awaiting publication, because every row in it is a version that already ran.

**And A1's own syllogism, applied rather than quoted.** A1 argued: _"version, diff and preview are
not properties of reading config; they are the apparatus of authoring it. A diff requires two
versions, and a second version exists only where something can be written."_ That inference is
sound, and it is the reason A1 could refuse the apparatus while lifting the ban on the read. Apply
it here and it gives the opposite answer, for a reason internal to the argument itself. A boot
ledger does have two versions, and the second one **does** exist because something was written — but
written to a file, by the operator, in git, through D2's only channel, and then deployed. A1's
implication was that a second version implies a **write path in the console**. That holds for
drafts, whose only possible author is the console. It fails for boots, whose author is the file
path D2 mandates. The apparatus A1 refused is the apparatus of making a second version; the ledger
is a record that one was made elsewhere, in the authorised place, and booted.

**The tense is the whole argument.** A preview is a rehearsal of a change nobody made — A1's words.
A draft is a change not yet made. A ledger row is a change already made, already deployed, already
serving traffic when the row was written. The console's data surfaces are all in that tense:
`GET /api/admin/automations/runs` with its per-run detail read lists executions that already
executed; `GET /api/admin/audit-log` lists actions already taken. Both are append-only, both are
written by the system rather than by an operator's edit, both are read-only over HTTP, and nobody
has ever read `automation_runs` as an automation editor. The boot ledger is that same shape with the
process as its subject instead of an automation or a user action. **It records; it never stages.**

**The one genuinely new mechanic, stated rather than buried: this surface writes.** It is the first
thing in this ADR whose own operation creates a row, and A1's bounds say "no write endpoint". Three
things about that, and the third is the one that matters:

- **No endpoint writes.** The two surfaces authorised below are `GET`s. The row is written by the
  **boot path**, and there is no HTTP verb anywhere that creates, edits or deletes one.
- **Writing a record is D1-authorised in terms** — _"Data CRUD is in scope; config mutation is out
  of scope"_ — and A3 already made exactly this move for share tokens: _"Minting a token is creating
  a record, which D1's cut line already permits."_
- **The row is an effect of a boot, never a cause of one.** It is written after the instance has
  already decided what it runs, from what it already ran. Nothing in the ledger is read by the boot
  path, and nothing in it can influence a later boot. A ledger row that a future boot consulted —
  "start from this version" — would be a config-mutation transport with a table for a front door,
  and it is refused below.

**Redaction, and it binds harder here than at surface 1.** A1's condition is restated verbatim
because it governs unchanged: **a config-reflection endpoint that leaks a secret is out of contract
— it is not a defective implementation of an authorised surface, it is an unauthorised surface.**
A1 added that _"values are redacted server-side, before serialisation; masking in the UI is not
redaction, because the payload is the boundary an operator's browser, proxy, and error tracker all
see."_ The ledger moves that boundary earlier, and the amendment must say so: the snapshot is
**persisted**, so redaction happens **at capture, before the row is written**, never on read. A row
redacted on the way out is a plaintext secret at rest in the operator's database, reachable by every
backup, every restore, every ad-hoc query, and every future reader that forgets to go through the
redactor. Capture-time redaction is what makes the rest of Part 2 safe, and it is the condition the
whole surface stands on. It covers **everything persisted in the row**, not only the field named
"snapshot" — the derived DDL is derived from config and can carry a config value with it.

Two conditions ride with it, following A3's precedent for `system.design_system_shares` exactly:

- **The ledger's `system.*` table is registered in `src/domain/models/app/tables/internal-tables.ts`,
  with any column that must not travel denylisted.** That registry exposes every `system.*` table
  read-only over MCP when `MCP_EXPOSE_INTERNALS=true`; an unregistered table breaks the companion
  test, and a registered one hands its columns to an MCP client. This is the second reason redaction
  must happen at capture: a snapshot redacted only on the HTTP read reaches an MCP client whole.
- **The ledger reuses A1's redactor and does not grow its own**, for the reason A3 gave the share
  reader — a second serializer is a second place to leak, and the first one's contract is not
  guarding it.

**Both sides of any diff are boots that happened.** This is the sharpest bound in Part 2 and the
precise place where the ledger would otherwise become the sandbox A1 refused. The diff is
**row-to-row**. There is no diff against an uploaded file, against a working copy, against a branch,
against a config typed into the console, or against anything else that did not boot on this
instance. A diff with one side that never ran is a preview of a change nobody made, which is A1's
refusal restated in the exact words A1 used, and it stays refused.

**What A6 authorises here — one surface.**

8. **Boot ledger** at `/_admin/changelog`, backed by `GET /api/admin/releases` and a per-release
   read — one row per boot whose app version or config hash changed, with the row-to-row diff
   rendered from the redacted per-boot snapshot, and a head view (`Changelog › <current>`) that is
   exactly the `GET /api/admin/config/schema` reflection A1 already authorises, re-homed from the
   retired Schema page. Admin-guarded on the D4 single guard; non-admin **404**.

---

#### What A6 does not touch

D1, D2, D3 and D4 stand unamended, and so do A1, A2, A3, A4 and A5 — A6 extends A1's authorisation
rather than re-opening it, it withdraws nothing, and the only thing it moves is where surface 1's
reflection is rendered. **Configuration is still code-only**: both surfaces read an object the
operator authored in `app.ts` / `app.yaml`, committed to git, and had validated at boot, there is
still no runtime config-mutation transport, and A4's clause holds verbatim — _l'opérateur n'édite
pas la config admin ; il n'édite que son `design`._ The `ai-chat` composer the Welcome page mounts
**needs no amendment, and this is not one for it**: D1 authorises data CRUD by name, and the console has carried
data writes since long before this amendment — `src/presentation/api/admin/links-routes.ts`
registers `POST /api/admin/links`, `PATCH` and `DELETE /api/admin/links/:slug` and the
`disable`/`enable` pair, and `src/presentation/api/admin/automations-routes.ts` registers
`/api/admin/automations/:name/pause` and `/resume` (routes cited by path and file rather than by
line, following A3's note that a line citation in an ADR rots on the next edit while a name does
not). A composer that operates on records is on the authorised side of D1's cut line; it would need
an amendment only if it operated on configuration, and it does not. Likewise **not granted and not
withheld here**, because they belong to the schema owners under D2 exactly as A3 left its own:
the shape of `app.decisions[]`, the `system.*` ledger table and its columns, and any retention or
pruning of ledger rows — pruning being a delete, which is data CRUD.

#### The bounded list restated — the list is the authorisation

Carried forward in full, because the enumeration is the mechanism. One quirk of the source is
reproduced rather than tidied: the running numbers 1–8 belong to the list A2 opened and A3
continued, so A1's two surfaces sit outside that sequence — they were enumerated before there was a
sequence to join.

- **A1** — the App-schema reflection `GET /api/admin/config/schema`, whose page at `/_admin/schema`
  **retires with A6** while the endpoint and its authorisation remain, re-rendered at
  `Changelog › <current>`; and the env viewer `/_admin/env` + `GET /api/admin/env`.
- **A2** — (1) `/_admin/design-system`; (2) the specimen previews at
  `/_admin/design-system/preview/:section`; (3) `GET /api/admin/design-system.json`;
  (4) `GET /api/admin/design-system.md`; (5) the offline `sovrium design-system` command.
- **A3** — (6) the anonymous, unlisted, revocable reader `GET /s/design-system/{token}`, with its
  admin-guarded mint and revoke affordances, under A3's confidentiality condition.
- **A6** — (7) `/_admin/decisions` + `GET /api/admin/decisions`; (8) `/_admin/changelog` +
  `GET /api/admin/releases` and its per-release read.

A4 and A5 authorise no introspection surface.

#### Exhaustive bounds, in A1's, A2's and A3's form

A surface authorised under A6 has: **no edit affordance in the UI, no write endpoint, no draft, no
sandbox, no preview of unsaved config, no diff against anything that did not boot, no rollback or
revert or re-deploy affordance, no scheduling of a future boot, no config upload of any kind, no
import path, no anonymous reader, no permissive overlay, no runtime write to the booted `App`, no
unredacted value at rest, no env value beyond what A1's masking condition already governs, and no
table data, record content or session-derived content.** Each item is authoring, authoring's
apparatus, or the redaction condition. A surface that acquires any one of them has left this
authorisation and needs its own decision.

Two of those deserve naming rather than listing, because they are what an operator will ask for
within a week of the ledger shipping. **A revert button is refused**: restoring a previous
configuration changes what the instance runs, which is A1's test failed outright, and the way to do
it is `git revert` and redeploy — D2's channel, the operator's own VCS, which is the mechanism D2
exists to preserve rather than duplicate. **An anonymous share of either surface is refused**: A3
authorised one anonymous reader for one projection under a mint-time disclosure condition written
for that projection, and neither an operator's internal architecture rationale nor their boot
history carries A3's justification that the artifact is _"worth sending to an agency"_. A share link
here would be a new decision, not an application of A3's.

And repeating the mechanism deliberately for the fourth time, because it is the mechanism and not a
flourish: **the surfaces enumerated in A1, A2, A3 and A6 are the authorisation, not an illustration
of it — a ninth surface is not covered by A6 and takes its own amendment.**

#### For a future agent holding a proposal

A1's test is unchanged and still governs first: _can the surface change what the instance runs?_ A6
adds the one A1 could not, because A1 had no ledger to reason about — _has what this surface
describes already happened?_ A surface that reports a past boot is observability, in the same tense
as a run record and an audit entry. A surface that describes a possible boot — a candidate, a draft,
an upload, a rehearsal, a restore — is authoring, whatever it is called and however read-only its
verb list looks. **Both sides of a diff must have run**, and the moment one of them has not, the
surface has left A6 and needs its own decision.

#### Contradiction check

Nothing in the body of this ADR contradicts A6. **D1's _"no version ledger/history"_ is the nearest
friction and is answered above**: its referent is ADR-021's draft store, the machine every other item
on that list belongs to, and a ledger of boots holds no candidate configuration and stages nothing.
D1 also authorises data CRUD by name, which is what writing a boot row is. D2 is untouched and is
the argument rather than an obstacle: the ledger's second version exists because the operator
authored it in a file and deployed it, which is the only channel D2 permits, and the ledger's refusal
of a revert affordance is D2 being enforced rather than tested. D3's ruling — the dashboard never
stages, validates, or publishes a config change — is unaffected: neither surface stages, validates
or publishes anything, and "publish" in D1's refused list is `draft → publish` of configuration, a
different verb from rendering a record of what already shipped. D3's clause that the dashboard
_"reads live config only insofar as it renders the operational data surfaces"_ is the friction A1,
A2 and A3 each named, and each recorded as a **description** of the 2026-06 surface set rather than
a ruling; A6 widens that set on the same footing, for the fourth time. D4 is unweakened — both
surfaces sit behind the single admin guard and 404 for a non-admin, and A6 authorises no anonymous
route.

---

### A7 (2026-09-17) — the specimen bound is on the TRANSPORT, and a specimen may run (extends A3)

> **Numbering note, recorded rather than tidied away — for the second time.** The package that
> commissioned this amendment calls it **A4**, and so does
> [DEC-150](../../user-stories/decisions.md), which cites "ADR-022 A4" for the rule stated below.
> There is already an A4, an A5 and an A6. Counting only the _surface-authorising_ amendments would
> make this one A7 as well, so both counts agree here and the letter is **A7**.
> [A6](#a6-2026-09-16--the-decisions-register-and-the-boot-ledger-extends-a1) hit the same collision a
> day earlier and recorded it rather than renumbering in silence; this is that note's second
> occurrence, which is the evidence that the parallel numbering is a habit and not an accident. A
> reader sent to "ADR-022 A4" for a rule about specimens will find an amendment about an embedded
> preset and conclude the rule was never written. DEC-150's citation is corrected by the schema
> owners, in their own file.

**RATIFIED 2026-09-22.** The line the founder signed (drafted 2026-09-17, dated 2026-09-22):

> **Ratified 2026-09-22 by the founder.** A7 is in force: the specimen bound is restated on the
> transport, under the conditions this amendment enumerates.

Until that line carries a date, A7 is **not** in force. What that means here is narrower than it was
for A6, and saying so precisely matters more than reciting the formula: A7 authorises **no new
surface**. It states a property the authorised surface already has, and hands it a guard. So an
unsigned A7 does not make anything refused that was permitted yesterday — it leaves the rule
unwritten, which is the state that produced the misreadings Part 2 below records.

---

#### Part 1 — the bound is on the transport, not on movement

[A3](#a3-2026-08-26--the-specimen-bound-is-restated-for-real-components-and-one-public-share-surface-is-authorised-extends-a2)
Part 1 replaced a markup proxy with three conditions on behaviour. Those conditions bound what can
**leave** a preview frame. They say nothing whatever about whether a control **moves**, and for a
time they were read as though they did.

**A specimen that hydrates its island is authorised to run.** It may change state that lives in the
reader's own browser — which tab is selected, which disclosure is open, which column is sorted, where
a divider sits, where a card has been dragged to, what has been typed into a field — and it may not
write. The test is not _"does it move"_ but **"does anything survive the reader closing the tab"**.
Nothing may.

This is [A2](#a2-2026-08-25--the-design-system-console-is-the-third-introspection-surface-extends-a1)'s
own argument for the scheme toggle, applied to a smaller object. A scheme toggle changes how the
reader's browser renders the page and nothing else; reading a design system in the scheme you read
everything else in is reading, not authoring. Dragging a specimen card is the same act on a smaller
object, and a rule that admits the first while refusing the second is drawing its line on how lively
the control looks rather than on what it does.

**It NARROWS nothing and WIDENS nothing, and this is the unusual part of the amendment.** Measured on
the running console 2026-09-17, before anything was designed: **40 of the 88 type pages already
hydrate at least one island** inside `[data-design-app-scope]`, every marker reaching
`data-island-ready="true"`; **17 of 17 interactions tried changed the DOM** under that scope; and
**zero non-`GET` requests left the page in any of them**. A3 clause 3 was never at risk. A7 therefore
does not move a bound under implementation pressure — the thing A3 said it would not do. It writes
down the rule the console has in fact been following, so that it can be guarded rather than merely
observed to hold.

The page says what the surface does. **A specimen is a component you
can use, not a picture of one** — which is the argument the console already makes for drawing real
`<input>`s rather than styled `<div>`s, and the argument A3 Part 1 made for the real renderer.

---

#### Part 2 — two consequences for the criteria that enforce A3 clause 1

A3 Part 1 clause 1 reads, in full: **no `form[action]`** anywhere in a preview frame, and _"a
specimen form element, if a specimen ever needs one, carries no action and no submit path."_ Two
substitutions had been made for it. Both are the same error as the textbox count A3 retired — a
proxy kept after it stopped tracking the property — and both are named here so the correction is
citable.

1. **A count of `<form>` ELEMENTS is not clause 1.** Clause 1 forbids `form[action]` and explicitly
   contemplates an action-less specimen form in the next breath. An assertion that counts `form` to
   zero forbids what clause 1 permits, and would have to be relaxed the first time a specimen
   legitimately needed one — at which point the relaxation looks like the bound moving, when the
   bound never said it.
2. **A control is not wired because it has a form ANCESTOR.** It is wired when the form that OWNS it
   carries a transport. Ancestry is the proxy; ownership plus transport is the property. The
   distinction is not academic on this surface: specimens are composed inside page scaffolding, so
   ancestry catches structure rather than behaviour.

Neither substitution weakens A3 clause 3, which is the substantive one and is untouched: the frame
issues no non-`GET` request at all and no cross-origin request at all. Clause 2 — the
submit/save/apply/publish/edit/update/reset accessible-name assertion — is likewise untouched.

---

#### What stays refused

**A type whose ONLY interaction IS a write stays refused.** The rule decides per type, on what the
interaction does rather than on how lively it looks, and `comments` is the one member of that set
today: a comment specimen that answered its control would be publishing a comment, which is a write
with no view-state half to keep.

Everything A2 and A3 refused stays refused, and the enumeration below is exhaustive in their form. A
specimen authorised under A7 has: **no form submission, no persisted mutation, no non-`GET` request,
no `/api/` call that is not a read, no upload, no account creation, no reader-supplied content that
outlives the tab, no edit affordance on configuration, and no write endpoint behind it.** A live
theme editor stays refused most of all — A7 makes specimens answer, which makes a Save button more
tempting, not less. **D2 forbids it and [ADR-020](./020-monetization-free-selfhost-paid-hosting.md)
D3 locates the paid alternative.**

And, for the fourth time because it is the mechanism rather than a flourish: **the surfaces
enumerated in A1, A2, A3 and A6 are the authorisation, not an illustration of it.** A7 adds none —
it restates a bound on the surfaces already authorised, and a further surface still takes its own
amendment.

#### What A7 does not touch

D1, D2, D3 and D4 stand unamended, as do A1, A2, A4, A5 and A6. A3's clause 2 and clause 3 stand
verbatim; only the reading of clause 1 is corrected, and only in the direction clause 1's own text
already carried. The schema, the catalogue and `catalog-specimens/` are ordinary schema decisions
belonging to the schema owners under D2 — A7 neither grants nor withholds them.

#### Contradiction check

Nothing in the body of this ADR contradicts A7. **D1's _"read-only operational data console"_ is the
nearest friction and is answered by the transport test**: a specimen that sorts its own column has
read nothing from the instance and written nothing to it, and the console's read-only property is a
statement about the instance rather than about the reader's viewport. D2 is untouched and is
reinforced: no specimen interaction reaches configuration, because there is still no runtime
config-mutation transport to reach it through. D3's ruling — the dashboard never stages, validates or
publishes a config change — is unaffected, since nothing a specimen does is staged, validated or
published; it does not outlive the tab. D4 is unweakened: every page carrying a specimen sits behind
the single admin guard, and the one anonymous surface A3 authorised is a reader over the same
projection, bounded by the same transport rule, which is exactly why that rule had to be written down
rather than left as an observed property.

---

### A8 (2026-09-22) — the config MCP and the desktop shell settings page (extends D2)

> **Numbering note, for once a short one.** [A7](#a7-2026-09-17--the-specimen-bound-is-on-the-transport-and-a-specimen-may-run-extends-a3)
> recorded that from its own letter onward the two parallel counts — all amendments, and
> surface-authorising amendments only — agree. They still agree. This is **A8** on either count,
> and it is the last time the question needs asking.

**RATIFIED 2026-09-22.** The line the founder signed (drafted blank on 2026-09-22, dated the same day):

> **Ratified 2026-09-22 by the founder.** A8 is in force: the three surfaces named below are
> authorised, bounded by the refusals this amendment enumerates.

> **Extended 2026-12-15 by [ADR-092](./092-desktop-ai-chat-editor.md) D1.** The desktop shell now
> contains three more surfaces: the **chat pane** (the AI chat editor), the **preview pane** (the
> live app) and the **deploy button** ("Put online"). The chat pane writes configuration only as
> files through the guarded writer that surface 10 authorises, from a stdio builder process; the
> preview pane shows what the instance serves and edits nothing; the deploy button hands the
> project to Sovrium Cloud or to the self-hosting guide. D1 and D2 are unchanged: nothing at
> `/_admin` edits configuration, and no config mutation travels over HTTP.

> **Amended 2026-12-16 by [ADR-092 A1](./092-desktop-ai-chat-editor.md#a1-2026-12-16--the-shells-final-shape)**
> (the founder's rulings on the design canvas). The 2026-12-15 note above is superseded on the
> surfaces it names: there is **no preview pane and no deploy button**. The shell's surfaces, as
> ADR-092 D1 now enumerates them: **one Sovrium window per open app** (several at once); the
> **app pane** (the person's real app, running locally, editing nothing); the **panel** with its
> **Chat**, **Context** (read-only) and **History** tabs; the **menu of apps** on the app's name
> ("New app…", "Open an app I already have…"); **Settings in two parts** (this app, with its
> **Passwords and keys** page; Sovrium for all apps) with **About Sovrium**; and the **Welcome**
> screen. "Put online" is no longer a hand-off to Sovrium Cloud: it is a Settings row opening the
> Sovrium Cloud **waiting list**, and "Host it yourself" is its own row opening the self-hosting
> guide. Part 3's enumerated settings scope is amended below. D1 and D2 are untouched: nothing at
> `/_admin` changes, and no configuration travels over HTTP.

Until that line carries a date, A8 is **not** in force, and — reading an unratified status the way
[A2](#a2-2026-08-25--the-design-system-console-is-the-third-introspection-surface-extends-a1) said
its own was to be read — a surface not covered is a surface **refused**. That bites hardest on
surface 10: the config **write** tools may not ship, may not be merged behind a flag, and may not
be "ready for the signature" in a branch that would land them. [A6](#a6-2026-09-16--the-decisions-register-and-the-boot-ledger-extends-a1)
inherited [A3](#a3-2026-08-26--the-specimen-bound-is-restated-for-real-components-and-one-public-share-surface-is-authorised-extends-a2)'s
note that _"implementation running ahead of authorisation is a thing to notice, not a thing to
launder"_, and kept it so the next amendment would not repeat it. This is that next amendment, and
it is the one where the cost of ignoring the note would be highest, because surface 10 is the first
thing this ADR has ever authorised that can change a running app.

**A7 and A8 are independent** — A7 restates a bound on specimens, A8 authorises a config
transport, neither depends on the other. Both carry the founder's signature of 2026-09-22.

**One amendment for three surfaces, and the reason is argument rather than dependency.** The
A2 + A3 precedent binds a dependent pair; this is not that. The read tools, the write tools and the
shell settings page could each be signed alone and none would be left pointing at nothing. What
binds them is that all three belong to one product decision —
[ADR-036](./036-desktop-app-local-development-environment.md), the free desktop app — and that
**each one is only safe because of where the other two stop.** The read tools are unremarkable
because the write tools are confined to stdio. The write tools are tolerable because the settings
page offers no editor beside them. The settings page can be "app settings only" because the write
tools already serve the editing need, so nothing has to be smuggled into it. Signed apart, each
would be argued against a line the other two had just moved.

---

#### Part 1 — the config MCP read tools, on any transport

**What is new is a transport, not a projection.** `{app}_config_read`, `{app}_config_validate`,
`{app}_config_schema` and `{app}_config_status` expose, over MCP, the configuration the instance
booted from, its validation findings, its JSON Schema, and its run state. Every one of those is
something [A1](#a1-2026-08-14--read-only-config-viewing-is-authorised-supersedes-alternative-3)
already authorises an admin to read at `GET /api/admin/config/schema`.

**It passes A1's test without argument.** _Can the surface change what the instance runs?_ No: the
four tools accept no configuration content, return a rendering of the booted `App`, and have no
write path. It is the mildest thing this ADR has been asked to authorise since the decisions
register, and for the same reason — it exposes nothing an admin cannot already read.

It still needs an amendment, for the reason A6 gave when it was in exactly this position: _"A new
path under `/_admin` is a new surface even when the bytes behind it were already reachable, because
the enumeration is the mechanism and an enumeration that bends to 'but the data was already
available' stops being one."_ A new **transport** is a new surface on the same footing, and rather
more so: an MCP tool is reached by a client the operator configured, not by a browser they are
already authenticated in.

**Redaction is the condition, in A1's words and A6's form: the tools reuse A1's redactor and do not
grow their own.** `redactAppConfigForReflection` (`src/application/use-cases/admin/config/redact-app-config.ts`,
reached through `config-reflection.ts`) is what makes surface 1 safe; a second serialiser for the
MCP path would be a second place to leak, and the first one's contract would not be guarding it.
A1's ruling governs unchanged and is restated because it is easy to relax by accident on a new
transport: **a config-reflection endpoint that leaks a secret is not a defective implementation of
an authorised surface — it is an unauthorised surface.**

**Transport-specific access, because MCP is reached two ways.** Over **HTTP**, the read tools sit
behind the MCP server's existing authentication and are **admin-only**, matching the D4 guard every
A1/A2/A6 surface sits behind. Over **stdio** there is no session to check and none is invented: the
process was spawned by the user, runs as the user, and reads a directory the user named, so the
operating system's process boundary is the whole of the authentication. Adding a token to a pipe
between two processes of the same user would be ceremony rather than security, and ceremony that
looks like security is worse than none.

**What A8 authorises here — one surface.**

9. **Config MCP read tools** — `{app}_config_read`, `{app}_config_validate`, `{app}_config_schema`,
   `{app}_config_status` — over **any** transport, reusing A1's redactor, admin-guarded on HTTP and
   process-scoped on stdio.

**Added 2026-09-24.** Surface 9 includes the MCP `prompts` capability, which projects the binary's
embedded agent skills read-only. It reads no configuration and writes nothing, so it adds no
surface; it is served over stdio only.

---

#### Part 2 — the config MCP write tools, and the clause they have to get past

**This is a reversal, not a clarification, and it is stated as one.** A1 opened by saying so about
Alternative 3, and the honesty is the mechanism: an amendment that reverses a decision while
describing itself as a reading of it teaches the next reader that the rules bend quietly.
**D2 names "the MCP config-mutation tools" among the things removed**, and A8 authorises config
mutation tools over MCP. On stdio. Under a default-off flag. That is a reversal of part of D2's
sentence, and no amount of framing makes it a clarification.

**It is also the first surface in this ADR's history to FAIL A1's test outright.** _Can the surface
change what the instance runs?_ **Yes.** A8 does not pretend otherwise, does not redefine the test,
and does not claim the watcher's involvement makes the answer no. Every previous amendment earned
its authorisation by passing that test; this one is authorised despite failing it, which means the
reasons have to be on the page rather than in the shape of the argument.

**Reason one: D2's channel is the file, and these tools write the file.** D2 does not forbid the
configuration from changing — it mandates _how_: _"The operator authors `app.ts` / `app.yaml`,
commits it to git, and re-deploys."_ A developer editing YAML in vim changes what the instance
runs, and always could. `sovrium init` writes a config file today. What D2 refuses is a
**runtime config-mutation transport** — a path by which a running instance rewrites its own
configuration without that configuration ever being a file the operator holds. These tools produce
a file on disk, in the operator's own folder, which the ordinary `--watch` path then reloads
exactly as it reloads a save from a text editor. The artifact is D2's artifact. The channel is
D2's channel. What changed is who is holding the keyboard.

**Reason two: what D2 actually deleted is not what A8 restores.** The Context section of this ADR
names the machine: _"a runtime draft → validate → preview → publish version ledger"_ — the
`/api/admin/schema/*` (a.k.a. `/api/draft/*`) backend, the version ledger, the sandbox preview, the
drift watcher and the parity feed. The removed MCP tools were **members of that machine**: they
wrote `create`/`update`/`delete` operations for fifteen config families **into the draft store the
instance read from**. A8 restores none of it. There is no draft, no ledger, no candidate
configuration, no publish verb, and nothing staged — the write either lands in the file or is
refused, and there is no third state in which a change sits waiting. A6 already had to separate
D1's term of art from its literal reading for the boot ledger; this is the same separation applied
to D2's.

**Reason three, and it is the load-bearing one: the thing D2 was protecting against stays refused,
literally.** D2's Rationale states the threat in its own words — _"a transport that can rewrite
tables, pages, automations, and auth at runtime, a large, high-value attack surface"_ — and the
danger in that sentence is **at runtime, over the network, on a deployment nobody is sitting at**.
So that is exactly what A8 does not authorise. The write tools are **stdio only**. On HTTP they are
**refused at parse time**, not at call time: an HTTP-served instance does not register them, so
there is no endpoint to reach, no flag an operator can flip by accident, and no configuration in
which a network client can attempt one and be denied. **D2 remains literal and complete on HTTP**,
and a deployed Sovrium server is exactly as closed as it was the day this ADR was written.

The stdio boundary is not a phased rollout of an HTTP version and must never be read as one. It is
the boundary, and the property it buys is that an attacker who can reach these tools already has
local code execution as the user — at which point they can edit `app.yaml` with `sed` and the tools
have added nothing to their reach.

**Reason four: [ADR-020](./020-monetization-free-selfhost-paid-hosting.md) D1 requires it.** D1
forbids gating any capability that runs on the operator's own compute and names **BYO-LLM AI
assistance** explicitly. A person editing their own file on their own machine through their own AI
subscription is operator-side in every component, and ADR-020 D1 says the local case is free.
This amendment is that decision's authorisation half; the product decision is
[ADR-036](./036-desktop-app-local-development-environment.md).

**The bounds, and every one of them is a condition of the authorisation rather than hardening to be
added later.** A surface authorised under surface 10 must satisfy all of:

1. **Default off.** `MCP_CONFIG_WRITE=1` enables the tools; absent it, they do not exist. An
   instance that has not opted in has no write path, and the opt-in is an environment variable, not
   a config key — a config key would let a config authorise its own editing.
2. **stdio only, refused at parse time on HTTP.** Not "rejected on call", not "guarded by the admin
   tier". The tools are not registered on an HTTP transport at all.
3. **A realpath jail** under `SOVRIUM_PROJECT_DIR`, admitting `yaml` / `yml` / `json` only, and
   excluding symlinks, `.git/`, `.claude/`, `.env` and the data directory. A tool that can write
   `.env` is a credential-writing tool; a tool that can write `.git/` rewrites history.
4. **`expectedSha` on every write.** A write whose base does not match what is on disk is refused,
   so a concurrent edit by the operator's own editor cannot be silently overwritten.
5. **Decode before write.** The candidate is decoded through the real `AppSchema` in an in-memory
   overlay, and **an invalid config never reaches the disk**. The findings come back instead. This
   is what keeps the failure mode at "the AI is told no" rather than "the app is broken and the
   file is the broken thing".
6. **Migration pre-flight where a server runs**, so a change that a live database would refuse is
   refused before the file changes rather than after the server has stopped.
7. **Destructive changes are refused in plain language, and `allowDestructive` is never set
   implicitly.** A column drop or a table drop is the operator's decision, taken in their own
   editor with the flag they typed themselves. An AI must not be able to delete a person's data by
   being agreeable about it.
8. **Every accepted write is snapshotted** (`config_undo` restores the previous one), so the local
   loop has a recovery path that does not require the user to know what git is. _(Since 2026-12-27
   that path is `sovrium history restore`, or History in the desktop app: see the note under
   surface 10.)_

**On `config_undo` and the ledger clause.** D1 refuses _"no version ledger/history"_ and A1 restates
it. The snapshot history is not that, for the reason A6 established and which applies here
unchanged: it holds **no candidate**. Every entry is a configuration that already booted. It is
reachable from the local shell and from `config_undo`, and it is **not** rendered at `/_admin`, does
not add a diff surface to the console, and does not become a restore button on any HTTP page — a
revert affordance in the console stays refused exactly as A6 refused it.

**What A8 authorises here — one surface.**

10. **Config MCP write tools** — `config_list_files`, `config_read_file`, `config_write_file`,
    `config_undo` — **stdio only**, gated on `MCP_CONFIG_WRITE=1` and **off by default**, refused at
    parse time on HTTP, writing **files** that the existing watcher reloads, under the eight bounds
    enumerated above.

> **Amended 2026-12-27 by [ADR-036 A8](./036-desktop-app-local-development-environment.md#a8-2026-12-27--the-ai-editor-has-no-undo-amends-d4-d6-and-d7)**
> (founder ruling, DEC-2174). **`config_undo` is removed** and surface 10 is the other three tools. Bound 8
> stands: every accepted write is still snapshotted. An AI corrects a wrong change with another one;
> a person puts a version back with `sovrium history restore` in a terminal, or goes back from
> History in the desktop app. The ledger clause reads the same with those two in place of
> `config_undo`: nothing of it is rendered at `/_admin`, and a revert affordance in the console
> stays refused.

---

#### Part 3 — the desktop shell settings page, and why an ADR about `/_admin` claims it

**The jurisdiction question, answered honestly first.** This ADR governs the admin dashboard. A
desktop shell is not the admin dashboard, is not served by the instance, and is not an HTTP surface
at all — so on a strict reading, ADR-022 has nothing to say about it and this part is
unnecessary. It is written anyway, and the reason is worth stating rather than assuming:
**ADR-022 does not own the shell, but it owns the refusal the shell must not breach.** A settings
page beside a running Sovrium app, in a product built to make config editing approachable, is the
single most likely place for a config editor to reappear — and it would reappear in a surface no
existing bound covers, asserted by no existing spec. Enumerating it here is what makes "app
settings only" a citation rather than an intention.

**What the surface is.** A settings page inside the desktop shell holding, exhaustively: the
template or project to open, the project folder, the port, the "connect your AI" instructions,
undo, reset-to-template, and the log view. Machine-local operating settings, which the shell turns
into the environment variables
[ADR-036](./036-desktop-app-local-development-environment.md) D3 enumerates.

> **Amended 2026-12-16 by [ADR-092 A1](./092-desktop-ai-chat-editor.md#a1-2026-12-16--the-shells-final-shape).**
> The enumeration above is superseded by [ADR-036](./036-desktop-app-local-development-environment.md)
> D4 as amended the same day: settings in **two parts**, this app's ("Put online", "Host it
> yourself", Passwords and keys, This app's folder) and Sovrium's for all apps (the AI, "Use your
> own AI tool instead", Language, Check for updates, About Sovrium). Switching apps moved to the
> menu of apps, undo to the History tab (since 2026-12-27 a going back, never an undo:
> [ADR-036 A8](./036-desktop-app-local-development-environment.md#a8-2026-12-27--the-ai-editor-has-no-undo-amends-d4-d6-and-d7));
> the port, reset-to-template and the log view are not in the design. The page now holds per-app items as well as machine-local ones, and the app's
> secret values (never written to the config file). **The test below is unchanged and still
> decides every item**: a setting whose state becomes part of the config file is refused.

**What it is not, and the test that decides it.** It holds nothing from the app's own
configuration: no table, no field, no page, no automation, no theme control, no `app.env[]` value.
The line is mechanical rather than aesthetic — **does the setting's state become part of the config
file?** If yes, it is a config editor wearing a settings page's clothes, and it is refused. If no,
it is a preference about how this machine runs Sovrium, and it is authorised.

This is [A4](#a4-2026-09-06--the-console-becomes-a-config-app-embedded-in-the-binary-extends-d3)'s
second test applied to a new object: _is the operator editing THEIR config, or SOVRIUM's?_ Here the
answer is neither — they are editing the **shell's**, which is a third category A4 had no occasion
to name, and the enumeration above is what keeps it from quietly becoming the first.

**And it is not at `/_admin`.** The placement is load-bearing. `/_admin` is governed by this ADR,
its bounds are asserted by shipped specs, and a settings page there would either breach them or
force them open. It would also ship machine-local settings to every headless server deployment,
where a "project folder" and a "template" mean nothing.

**What A8 authorises here — one surface.**

11. **The desktop shell settings page** — app settings only, in the shell, never at `/_admin`,
    holding only settings whose state does not enter the config file.

---

#### What stays refused — the clause this amendment exists to protect

Every `/_admin` refusal survives A8 **completely intact**, and this is the half of the amendment
that will matter in a year:

- **The console keeps every bound**: no edit affordance in the UI, no write endpoint, no draft, no
  version ledger, no history, no diff against anything that did not boot, no sandbox, no preview of
  unsaved config, no rollback or revert or re-deploy affordance, no config upload, no import path.
  A8 adds nothing to `/_admin` and removes nothing from it.
- **HTTP config mutation stays refused, literally.** D2 is untouched on HTTP. There is no
  `/api/admin/schema/*`, no `/api/draft/*`, no runtime config-mutation endpoint, and no HTTP MCP
  write tool.
- **No visual config editor and no AI config editor** — in the binary, in the console, or in the
  shell (one exception, in the desktop shell only: the person renames their app by hand, ADR-092
  A4). The tweakcn shape A2 refused stays refused, and A7's warning applies with more force here
  than anywhere: A8 hands config editing a much larger audience, which makes a Save button more
  tempting, not less.
- **The existing specs are the regression fence, by name**: `ADMIN-CONFIG-SCHEMA-013`,
  `ADMIN-CONFIG-ENV-011`, `ADMIN-DESIGN-SYSTEM-003` and `API-ADMIN-DESIGN-SYSTEM-009`, together
  with the `Admin Config Only` drift gate. They were green before this amendment and must be green
  after it. If the desktop programme ever starts to need one of them relaxed, it has wandered into
  the surface this ADR refuses, and the relaxation is the signal rather than the fix.

#### The bounded list restated — the list is the authorisation

- **A1** — the App-schema reflection `GET /api/admin/config/schema`, whose page at `/_admin/schema`
  retired with A6 while the endpoint and its authorisation remain, re-rendered at
  `Changelog › <current>`; and the env viewer `/_admin/env` + `GET /api/admin/env`.
- **A2** — (1) `/_admin/design-system`; (2) the specimen previews at
  `/_admin/design-system/preview/:section`; (3) `GET /api/admin/design-system.json`;
  (4) `GET /api/admin/design-system.md`; (5) the offline `sovrium design-system` command.
- **A3** — (6) the anonymous, unlisted, revocable reader `GET /s/design-system/{token}`, with its
  admin-guarded mint and revoke affordances, under A3's confidentiality condition.
- **A6** — (7) `/_admin/decisions` + `GET /api/admin/decisions`; (8) `/_admin/changelog` +
  `GET /api/admin/releases` and its per-release read.
- **A8** — (9) the config MCP **read** tools on any transport; (10) the config MCP **write** tools,
  stdio-only and default-off, under Part 2's eight bounds; (11) the desktop shell settings page,
  app settings only.

A4 and A5 authorise no introspection surface; A7 authorises none either — it restates a bound.

#### Exhaustive bounds, in A1's, A2's, A3's and A6's form

A surface authorised under A8 has: **no HTTP write path of any kind, no write tool registered on a
non-stdio transport, no write enabled by default, no write outside the realpath jail, no write
without an `expectedSha` match, no write of a config that failed to decode, no implicit
`allowDestructive`, no draft, no staged or candidate configuration, no version ledger rendered at
`/_admin`, no revert affordance on any HTTP surface, no edit affordance in the console, no visual
or AI config editor anywhere, no AI credential stored or proxied by Sovrium, no setting whose state
enters the config file, no second redactor, no unredacted value in a reflection, and no table data,
record content or session-derived content in any of it.** Each item is authoring beyond the
authorised channel, authoring's apparatus, or the redaction condition. A surface that acquires any
one of them has left this authorisation and needs its own decision.

Two deserve naming rather than listing, because they are what will be asked for first. **An HTTP
config write endpoint is refused** — it is D2's literal prohibition, the threat D2's Rationale
names, and the precise thing the stdio boundary exists to exclude; a request for it is a request to
reverse D2 entirely, which is a new decision and not an extension of this one. **A config editor in
the shell is refused** — the shell is where it is most tempting and least bounded, and Part 3's
test decides it mechanically.

#### For a future agent holding a proposal

A1's test still governs and still decides most cases: _can the surface change what the instance
runs?_ A6 added the tense test: _has what this surface describes already happened?_ A8 adds the one
it was forced to add, because it is the first amendment whose surface answers **yes** to A1:

**Through which channel, and reachable by whom?** A surface that changes what the instance runs by
**writing the operator's config file**, from a **process the operator's own machine spawned**, is
D2's channel with a different author at the keyboard — that is surface 10 and it is bounded by
Part 2's eight conditions. A surface that changes what the instance runs **over a network**,
through **an endpoint**, or by writing **anywhere other than the config file** — a database row, a
draft store, a ledger, an overlay, a running `App` object — is the runtime config-mutation
transport D2 deleted, and it stays deleted. **The stdio boundary is not a stage of a rollout. It is
the answer.**

And the mechanism, deliberately for the fifth time: **the surfaces enumerated in A1, A2, A3, A6 and
A8 are the authorisation, not an illustration of it — a twelfth surface is not covered by A8 and
takes its own amendment.**

#### What A8 does not touch

D1, D3 and D4 stand unamended, as do A1, A2, A3, A4, A5, A6 and A7. **D2 is amended in exactly one
respect and in no other**: its clause removing "the MCP config-mutation tools" is reversed for
**stdio, under Part 2's eight bounds**, and stands verbatim everywhere else. Configuration is still
code-only — authored in `app.ts` / `app.yaml`, held in the operator's own folder, decoded before it
is written and validated at boot — and there is still **no runtime config-mutation transport over
HTTP**. A4's clause holds verbatim: _l'opérateur n'édite pas la config admin ; il n'édite que son
`design`_ — the write tools write the operator's app config, never `src/admin/**`, which remains a
fork if anyone tries.

Not granted and not withheld here, because they belong to the schema owners under D2 and to the
implementation phases under [ADR-036](./036-desktop-app-local-development-environment.md): the
shape of `status.json`, the `ConfigFinding` contract behind `validate --json`, the snapshot
retention policy in `<dataDir>/history/`, the `sovrium mcp` verb's own CLI surface, and the
desktop shell's design, which is `product-surface-pilot`'s craft.

#### Contradiction check

**D2 is the contradiction, and it is met in Part 2 rather than finessed**: its channel is the file,
these tools write the file, the machine it deleted is not restored, and its literal prohibition
survives intact on HTTP, which is where its Rationale locates the threat. D1's
_"read-only operational data console"_ is untouched — A8 authorises nothing at `/_admin`, and the
console remains as read-only as it was. D1's _"no version ledger/history"_ is not engaged: the
snapshot history holds no candidate and is not rendered in the console, on A6's reasoning. D3's
ruling — the dashboard never stages, validates or publishes a config change — is unaffected,
because none of the three surfaces is the dashboard. D4's single admin guard is unweakened: the
read tools are admin-only on HTTP, the write tools are not on HTTP at all, and the settings page is
not served by the instance. The nearest remaining friction is D3's clause that the dashboard
_"reads live config only insofar as it renders the operational data surfaces"_ — recorded by A1,
A2, A3 and A6 as a **description** of the 2026-06 surface set rather than a ruling, and not engaged
here at all, since A8 widens no dashboard surface.

---

### A9 (2026-10-06) — the operational read surface is mirrored over the HTTP data MCP (extends D1 and D4)

**DECIDED 2026-10-06 by the founder**, in approving the admin-reads plan, and recorded as
[DEC-291](../../user-stories/decisions.md) with its story
[`US-AI-MCP-SERVER-ADMIN-READS`](../../user-stories/as-developer/ai/mcp/server-admin-reads.md).
A9 writes that decision into the ADR it belongs to. It is in force on the strength of that approval
and carries no separate blank signature line, for a reason the next paragraph gives.

**A9 authorises no surface on the bounded list, and that is deliberate rather than an oversight.**
The list A1, A2, A3, A6 and A8 maintain enumerates **introspection** surfaces — the ones that show
an admin the configuration, or something derived from it — and the rule _"a twelfth surface takes
its own amendment"_ governs that list. A9 adds nothing to it. What A9 extends is D1's **operational
data** console: the run histories, overviews and catalogues that `GET /api/admin/*` already serves an
admin. Like [A8 Part 1](#part-1--the-config-mcp-read-tools-on-any-transport), **what is new is a
transport, not a projection**: no datum becomes readable by anyone who could not already read it,
and nothing becomes writable at all.

#### The decision, in five clauses

1. **Parity, not raw table reads.** The admin operational READ surface is mirrored over the HTTP
   data MCP as tools named `{app}_admin_<area>_<verb>`. Each runs **the same use-case and the same
   wire schema** as the `/api/admin/*` GET route it mirrors; its text content is that route's JSON
   body and decodes against that route's response schema. It is not a second read path and not a
   raw `system.*` table read: the raw internals tools stay what they were, and the admin read tools
   are the preferred surface for any question the console answers.
2. **Admin only, enforced twice.** The tools are offered in `tools/list` only to an admin-tier
   credential, and a call by name from any other role is refused at call time — hiding is not the
   enforcement. D4's single admin guard is the guard; there is no new tier. A not-found answer is
   one answer for an unknown and a malformed id, mirroring the route's anti-enumeration `404`.
3. **Names reserved by exact compiled name.** Not by an `admin_` table prefix, which would refuse
   every existing `admin_*` table on every instance. When the MCP route mounts, the user-tool and
   admin-tool name SETS are compared and any coincidence refuses the boot naming the table —
   whatever the gating flag says, so the flag never changes whether an instance boots. Role
   visibility keys on the same exact names, never on an `_admin_` infix.
4. **Gated by `MCP_EXPOSE_INTERNALS`, no new variable.** The admin read tools share the raw
   internals' audience, default and off-reason; `false` removes and refuses both families, admins
   included.
5. **Audited exactly as the HTTP route is, plus the MCP ledger.** A call writes the admin audit
   event its mirrored route writes, and none where the route writes none — parity, not invention.
   Independently, every call, failures included, writes its `ai_tool_calls` row under
   `MCP_AUDIT_ENABLED`; the two trails are separate, so turning the MCP ledger off never silences
   the admin audit log. **The raw internals reads are audited too**, so a read of `system.*` over
   MCP leaves the same trace as the same read over HTTP. The
   internals audit-list tool is the single exception, so that reading the trail does not grow it.

#### The invariant, and how it is held

**Every admin GET has an MCP read tool.** An admin read reachable over HTTP and not over MCP is a
defect of this amendment, not a backlog item; so is an admin read tool mirroring no route.

That invariant is **mechanically enforced** by the ENFORCING drift check `Admin MCP Parity`
(`scripts/drift/check-admin-mcp-parity-drift.ts`, Global Drift Check, `--skip-admin-mcp-parity`): a
two-direction set diff of every mounted `GET /api/admin/*`, read from the route table of a real boot
of the server composition, against the shared admin read-operation registry and the MCP admin tools
compiled from it. It has no ignore list. A GET that changes state, such as the OAuth connection
callback, leaves the read family only by being declared in `ADMIN_GET_ACTIONS` beside the registry,
with its reason. Behaviour parity (answers, audit events, redaction) remains the E2E half.

#### What A9 explicitly does not decide

- **Admin ACTIONS over MCP are not decided — they are not refused either, they are unauthorised.**
  Retry, pause/resume, approve/reject, link enable/disable and every other admin write remain
  reachable over HTTP only. Exposing any of them over MCP takes **a separate founder decision**, and
  until it is given an admin action tool may not ship, be merged behind a flag, or sit "ready" in a
  branch that would land it — A3's note on implementation running ahead of authorisation applies.
  The admin read tools carry `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`,
  and an action tool cannot be smuggled in under the same family name.
- **Config mutation over HTTP stays forbidden, and A8 is unchanged.** The admin read tools read
  operational data, never configuration, and no tool in the family writes anything. D2's literal
  prohibition — no runtime config-mutation transport over HTTP, no HTTP MCP write tool — stands
  verbatim, and the config write tools stay stdio-only and default-off under A8 Part 2's eight
  bounds.

#### What A9 does not touch

D2 and D3 stand unamended, as do A1 through A8. **D1 is extended in exactly one respect**: the
read-only operational data console's reads are now also reachable as MCP tools, read-only. **D4 is
applied, not weakened**: its single admin guard is the gate on the new transport. The bounded list
of introspection surfaces is unchanged at eleven.

#### Contradiction check

D1's _"read-only operational data console"_ is the clause most engaged, and it is satisfied: the
console's reads gain a transport, the console gains no write, and the transport gains none. D2 is
not engaged: nothing in the family reads or writes configuration. D3's ruling that the dashboard
never stages, validates or publishes a config change is unaffected. D4's guard is the guard. A8's
_"no HTTP MCP write tool"_ is the nearest friction, and it is met literally — the HTTP data MCP gains
read tools only, and the founder decision that would be needed to change that is named above as
not taken.

### A10 (2026-10-08) — a deploy is a file written by another principal (stub; extends A8 and D2)

Decided in [ADR-041](./041-sovrium-cloud-fleet-systemd-per-app.md) D2, recorded here by cross-reference
only: D2's ban is restated as _no app accepts a mutation of its OWN configuration over its OWN HTTP
surface_, and a hosted deploy is a file written into ANOTHER unit's release directory by ANOTHER
principal, applied by the ordinary boot or watch path — A8's shape on a fleet machine. A10 adds
nothing to the bounded list, no `/_admin` surface and no HTTP write tool. Its status follows ADR-041's.

### A11 (2026-10-17) — the design system leaves as a portable bundle (extends A2 and A3)

> **Numbering note.** The programme brief that commissioned this text called it "A9". A9 and A10
> were already taken (the HTTP admin MCP, 2026-10-06; the ADR-041 stub, 2026-10-08), so it is
> **A11**, and the import reading that travels with it is **A12**. Nothing else moved.

**ACCEPTED — RATIFIED 2026-10-17 by the founder.** A11 is in force in full: surfaces 12–16 and the
restatements of surfaces 3 and 5 are authorised, bounded by the refusals this amendment enumerates.
Surface 16, the share-reader archive `GET /s/design-system/{token}.zip`, is authorised under the
conditions its clause enumerates.

**Surface 16 cannot ship before surface 12.** The share route serves the archive surface 12's
builder produces; it ships together with surface 12 or after it, never alone.

**Why this needs an amendment at all.** A2 authorised one projection in five costumes and closed the
list. Every surface below wears the **same projection** — `design.*` and `theme.*`, read out of the
booted `App`, through the same builder (`buildDesignSystem`) — but a new costume is still a new
surface, and the mechanism this ADR has repeated five times is that a new surface comes back and
argues. This is that argument, and it is a short one, because nothing here changes what the
projection contains. It changes **how much of it leaves in one piece**: the token documents for both
schemes, the agent brief, the stylesheet the instance compiled, a rendered component kit, and
projections of those tokens into the formats other design tools read.

#### What A11 authorises — one bundle, one builder, and its readers

The bundle is a directory with a `manifest.json` listing every file it holds with its media type,
byte count and sha256. It is built **once**, by one pure projection over A2's projection; every
reader below serialises that one build and none grows its own. HTTP, MCP and CLI answer the same
bytes for the same booted config.

12. **`GET /api/admin/design-system.zip`** — the whole bundle as one archive.
13. **`GET /api/admin/design-system/bundle`** — the bundle's `manifest.json`, equal to the one inside
    the archive; and **`GET /api/admin/design-system/bundle/file?path=<p>`** — one **text** file of
    the bundle. `path` must equal a `files[].path` of the manifest exactly: it is a key into a
    closed list, never a filesystem path, so a traversal (`..`, a leading `/`, a backslash, an
    encoded separator) and a binary entry (a font, an image) are both refused, with the same
    not-found answer the D4 guard gives, not a `403`.
14. **`GET /api/admin/design-system.css`** — the stylesheet the instance compiled its theme from,
    under shadcn's variable names, `:root` and `.dark`.
15. **The admin MCP read tools for 12–14**, under A9's five clauses unchanged:
    `{app}_admin_design_system_bundle` (the manifest), `{app}_admin_design_system_bundle_file` (one
    text file, the same closed-list rule) and `{app}_admin_design_system_css`. A9's invariant —
    every admin GET has an MCP read tool — **applies to surface 12 and is met by 13**: the archive
    is the same files the manifest and per-file reads already answer, and an MCP client reads a
    bundle file by file. That equivalence must be **declared mechanically**, beside the read
    registry, with its reason, so `Admin MCP Parity` reports it instead of failing on it. It must
    **not** be done by adding the archive to `ADMIN_GET_ACTIONS`: that list means "a GET that
    changes state", and the archive changes nothing.

Two existing surfaces are **restated, not added** — they gain a lens, not a costume:

- **Surface 3 gains `?mode=light|dark`** (and its MCP tool a `mode` argument). Without the parameter
  the document is byte-identical to today's; with it, the same document shape answers the dark
  scheme. It is A2's own precedent for the preview routes — _"a lens on one config, not a variant of
  it"_ — since the committed config already fully determines both schemes. An unknown mode is a
  `400` naming the accepted values.
- **Surface 5 gains `--format bundle --output <dir>` and `--mode light|dark`.** The command stays
  offline: it reads a config file and writes a directory, touching no running instance. It refuses a
  non-empty output directory without `--force`, so it never mixes its files with anyone else's.

**Provider adapters are projections inside the bundle, not surfaces of their own.** The bundle's
`adapters/` folder holds the same tokens re-expressed for Claude Design, Figma (its DTCG import
profile), Tokens Studio (which Penpot also reads) and Style Dictionary. Each is a pure function of
the bundle's own `tokens/`, byte-derivable from them, and reached only through surfaces 12–15 and
5 — there is no `/api/admin/design-system/figma` and there must not be one. Each adapter targets a
contract pinned as a fixture under `scripts/baselines/design-system-adapters/`, held byte-equal by
`Design Adapter Contract Drift`, so a provider changing its format surfaces as a deliberate
re-pull rather than as a silently broken export. Adding a provider adds a folder inside the bundle
and a fixture, not a surface, and takes no amendment; adding a **route or tool per provider** does.

**And one share surface, signed by the founder on 2026-10-17:**

16. **`GET /s/design-system/{token}.zip`** — the same archive, behind the same unlisted, revocable,
    high-entropy token as surface 6, resolving through the same lookup. **Status: AUTHORISED —
    signed by the founder 2026-10-17.** It cannot ship before surface 12, and it is mounted as an
    ordinary route, never behind a default-off flag: a route that exists and answers no is a route
    someone will flip. It inherits every one of A3 Part 2's conditions, and **A3's confidentiality condition widens with it**: the bundle carries the prose
    (`DESIGN.md`, per-component guidance with its `dont` entries) in a form that is copied and kept,
    so the mint affordance must state, before the link exists, that the share now also lets a reader
    **download** the whole design system, prose included, and keep it after the link is revoked.
    Revocation stops future downloads; it cannot recall a copy, and the disclosure says so.

#### Bounds on the bundle's content — conditions, in A1's sense

A bundle that carries any of the following is **not a defective implementation of an authorised
surface — it is an unauthorised surface**:

- **No env value and no table data**, no record content, no session-derived content — A2's
  projection bound, carried into every file of the bundle, adapters included.
- **No network resource and no base64.** The component kit opens from disk with the network off:
  it loads nothing by URL, embeds no `data:` payload, and runs no script that issues a request. This
  is A3 Part 1 clause 3 made total — not "only same-origin `GET`s" but no request at all, because a
  file opened from a designer's laptop has no origin to be same with. Fonts and images are copied as
  files.
- **The kit is a rendering, never an editor.** A7's bound is on the transport, and the kit has none:
  no `form[action]`, no submit or save control, nothing that can write anywhere. A specimen may
  still be a real control that moves; it changes nothing.
- **One builder.** A second serialiser for the archive, the share zip or an adapter is a second
  place to leak, and the strict response contracts would not be guarding it.

#### What stays refused

The bundle is an export, and **the instance never reads one back**. No route, tool or console
affordance accepts a bundle, a token file or an adapter output — no upload, no "import theme", no
drop target in `/_admin`. A2's bound _"no export-then-reimport round trip"_ is restated in exactly
one respect, by A12, and only for an **offline CLI writing the operator's file**; every form of it
that touches the instance stays refused here. No token editor, no colour picker, no live theme canvas:
the tweakcn refusal A2 drew stands, and a bundle that a designer edits in Figma is edited **in
Figma**, on their machine, never in Sovrium.

#### Exhaustive bounds, in A1's, A2's, A3's, A6's and A8's form

A surface authorised under A11 has: **no edit affordance in the UI, no write endpoint, no non-`GET`
route on any new path, no upload or import path on the instance, no draft, no version ledger, no
diff, no sandbox, no preview of unsaved config, no token editor, no colour picker, no route or tool
per provider, no second builder, no path parameter that is a filesystem path, no binary over the
per-file read, no network resource or base64 payload in the kit, no env value, no table data, no
record or session-derived content, and no anonymous archive served before surface 12 ships.** A surface that
acquires any one of them has left this authorisation and needs its own decision.

#### The bounded list restated — the list is the authorisation

A1 (the schema reflection, the env viewer) · A2 (1)–(5) · A3 (6) · A6 (7)–(8) · A8 (9)–(11), each as
[A8's restatement](#the-bounded-list-restated--the-list-is-the-authorisation-1) gives them, with
surfaces 3 and 5 restated above · **A11 (12) the bundle archive, (13) the manifest and per-file reads,
(14) the stylesheet, (15) their admin MCP read tools, (16) the share-reader archive, signed
2026-10-17.** A9 and A10 add nothing to the list. **A seventeenth surface is not covered by A11 and takes
its own amendment.**

#### What A11 does not touch

D1, D2, D3 and D4 stand unamended, as do A1 through A10. D4's single admin guard gates 12–15, and the
new paths join the guard pairs the route-gate census reads; 16 sits on A3's token lookup and nothing
else. A9 is applied, not extended. Not granted and not withheld here, because they belong to the
schema owners under D2 and to the implementation: the bundle's file layout and `format` version, the
component-kit manifest, each adapter's exact field mapping, and the archive's encoding.

#### Contradiction check

A2's _"the two export formats are one-way by design"_ is the nearest friction, and it holds: the bundle
adds formats and keeps the direction — nothing in A11 reads any of them back into an instance. A3's
confidentiality condition is engaged by surface 16 and is widened rather than inherited, above. A9's
invariant is engaged by surface 12 and met by 13 under a declaration, not an exemption. D2 is not
engaged: nothing here writes configuration. D3's ruling — the dashboard never stages, validates or
publishes a config change — is unaffected. D1's refusals are untouched. The nearest remaining
friction is D3's clause that the dashboard _"reads live config only insofar as it renders the
operational data surfaces"_, recorded by A1, A2, A3 and A6 as a description of the 2026-06 surface
set rather than a ruling, and widened here on the same footing.

### A12 (2026-10-17) — `sovrium design-system import` is a file-to-file conversion (restates A2's round-trip bound; reads D2 and ADR-020)

**ACCEPTED — RATIFIED 2026-10-17 by the founder** together with
surface 16, and written here by the owning agent at the founder's explicit direction. The programme plan required this signature before any RED spec for
the import command; it is given.

> **Ratified 2026-10-17 by the founder.** A12 is in force: `sovrium design-system import`
> is authorised under the bounds below, and A2's round-trip bound is restated in the one respect
> this amendment names.

**This is a restatement of a bound, and it says so.** A2's exhaustive bounds end with _"no
export-then-reimport round trip"_, and its reason is written down: _"an import path would be a
config-mutation transport with a file-upload for a front door."_ A6 and A8 repeat _"no import
path"_ for the console. An import command meets the first sentence head-on, so A12 does not call
itself a reading of it — the honesty is the mechanism, as A1 and A8 Part 2 established. What it
shows is that **A2's reason does not reach this command**, and that the bound can therefore be
restated in one respect while every other respect stands.

**What A12 authorises.** `sovrium design-system import <file> [--from <format>] [--dry-run | --write]`
reads a token file a design tool produced — Claude Design's `tokens.json`, a Figma Variables DTCG
export (one file per mode, or a folder of them), a Tokens Studio multi-set folder, a Style Dictionary
source tree, a DTCG document with a resolver or a dark file, CSS variables, or a Tailwind `@theme`
block — converts it, through one adapter per provider, into canonical DTCG, maps that onto the
`design` key once, and writes the operator's **config file**: the `design` key of a YAML or JSON
config, or, for a TypeScript config, a sidecar `design.json` beside it plus a printed `$ref` line for
the operator to paste. The ordinary watcher, or the next boot, applies it. That is all.

**Why A2's reason does not reach it — three reasons, in A8 Part 2's form.**

**Reason one: it is D2's channel.** D2 does not forbid configuration from changing; it mandates
_how_ — the operator's file, committed and redeployed. `sovrium init` writes a config file today,
`sovrium library add` writes one ([ADR-035](./035-documentation-co-located-with-code.md) records it
as _"the same class of act as `sovrium init`. It is not a config-mutation transport"_), and a
developer pasting colours into `app.yaml` by hand does exactly what this command does, slower. A
converter that produces the bytes the operator would otherwise type is that class of act.

**Reason two: the front door A2 feared does not exist.** A2's sentence locates the danger in **a
file upload to the instance** — a request body that rewrites a running app. This command has no
request body, no route, no port and no instance: it is a local process the operator ran, reading a
local file, writing a local file. On HTTP, **D2 stays literal and complete**; there is still no
endpoint, upload or MCP tool by which anything reaches a running instance's configuration.

**Reason three: it is not an editor, by [ADR-020](./020-monetization-free-selfhost-paid-hosting.md)'s
own line.** ADR-020 keeps the self-hosted product free of a **visual or AI config editor**, in the
binary, in `/_admin` and in the desktop shell. This command is neither: it has no canvas, no picker,
no preview to tweak and no model in the loop. It is **deterministic** — the same input file gives
the same bytes, every time — and it decides nothing the input did not state. The editing happened
in Figma, Penpot or Claude Design, on the operator's side; Sovrium converts the result. And because
it is operator-side compute in every component, ADR-020 D1 does not merely allow it to be free — it
requires it.

#### Bounds — each one a condition, not a preference

1. **Offline and local.** No network egress: the command reads a path, never a URL, and calls no
   provider API (no Figma REST, no Tokens Studio sync). No AI, no model, no key.
2. **Deterministic and idempotent.** Same input, same output bytes; a second `--write` with the same
   input changes nothing.
3. **`--dry-run` writes nothing** and prints the `design` diff plus an unmapped report — every token
   it could not place, by name. Text styles outside the type ladder are reported, never invented.
4. **It writes the config file and nothing else** — only the `design` key of a YAML or JSON config,
   or a new sidecar `design.json` beside a TypeScript one. It never edits a TypeScript file, never
   writes a database row, a draft, an overlay or a running `App`, and writes only beside the config
   it was pointed at.

   > **Amended 2026-12-27 by [ADR-273](./273-one-file-layout-and-changes-as-file-sets.md)**
   > (founder ruling, DEC-2173 A1.12: the layout rule applies to import and bundle too). For
   > an app whose root is `app.yaml`, "the config file" means the configuration in the layout of
   > ADR-273 D1, which is several files. A first `design` is written to `config/design.yaml`, and
   > `app.yaml` gains the line that names it. A `design` the app already has is changed where it is
   > written. `config/` counts as "beside the config", and nothing outside the configuration is
   > written. A JSON root, a TypeScript config and the rest of this bound are unchanged.

5. **It decodes before it writes.** The result is validated against `AppSchema` first; a write that
   would fail `sovrium validate` is refused, with the finding.
6. **Components are never imported**, and the report says so. A bundle's component kit is an
   export; the import reads tokens only.
7. **Never over HTTP, never in the console, never an MCP tool** on any transport. An import tool on
   the stdio config MCP is not authorised here: A8's write tools may already write a `design` key the
   operator's AI composed, and a converter wired into that channel is a separate decision.
8. **No env value, no secret, no table data** enters or leaves the conversion.

#### What stays refused

Every form of import that touches an instance: an upload route, an "import theme" button in
`/_admin`, a drop target in the desktop shell's settings page, an HTTP or MCP import tool, a
watched inbox folder the instance polls. A2's _"no export-then-reimport round trip"_ **stands for
all of them**; A12 restates it only for an offline CLI writing the operator's own file. An
interactive importer — choose which colours to keep, preview, adjust — is an editor and stays
refused; the operator's diff tool and their git history are the review step, exactly as they are
for every other config change.

#### What A12 does not touch

D1, D3 and D4 stand unamended, as do A1 through A11; D2 is **read, not amended** — its channel is the
file and this command writes the file. A2 is restated in the one respect named above. Not granted
and not withheld: the `design` mapping rules, which keys round-trip losslessly, and the unmapped
report's shape, which belong to the schema owners under D2.

#### Contradiction check

A2's round-trip bound is the contradiction, and it is met by restatement rather than finessed: the
reason A2 gave is quoted, and the command is shown to sit outside it on every axis that reason
names. A6's and A8's _"no import path"_ bind the console and are untouched — nothing here is in
`/_admin`. ADR-020's ban on a visual or AI config editor is met literally. D2's prohibition on a
runtime config-mutation transport is untouched on HTTP and nowhere engaged, since nothing here runs
inside an instance.

### A13 (2026-10-19) — pages cross the same file boundary (restates A12 bounds 4 and 6 for pages; widens A11's projection; reads ADR-020)

**ACCEPTED — RATIFIED 2026-10-19 by the founder.** The three answers below settle the points the
draft left open, and the text that follows already carries them.

> **Q1 — Should a share link carry pages?** No: pages are excluded.
> Surface 16 serves the bundle without `pages/`; clause (b) below records the refusal.

> **Q2 — What should the shipped export draw** for islands and data-bound nodes? A small synthetic
> dataset, kept in `src/`, so every export of any app draws its islands populated. Bound 8 below carries it.

> **Q3 — Should snapping to the scale stay out?** Yes. The packages build, tag, export and report.
> They may highlight the layers that carry off-scale values and name the nearest token, but they
> never change a layer; snapping needs its own amendment. Bound 11 and the plugin
> conditions below carry it.

> **Ratified 2026-10-19 by the founder.** A13 is in force: the page export and the page import are
> authorised under the bounds below, A12 bounds 4 and 6 are restated in the one respect each names,
> and A11's projection widens under clause (a) only.

**What changes, in one sentence.** A11 lets the design system leave as a bundle and A12 lets a
design tool's **tokens** come back as the operator's file; A13 lets the operator's **pages** make
the same trip — out as drawings a design tool opens, back as page entries in the operator's file —
under A12's bounds, two of which it restates in the one respect each names.

**This is a restatement of two bounds and a widening of one projection, and it says so.** A12
bound 6 reads _"Components are never imported, and the report says so. A bundle's component kit is
an export; the import reads tokens only."_ A12 bound 4 reads _"It writes the config file and
nothing else — only the `design` key of a YAML or JSON config, or a new sidecar `design.json`
beside a TypeScript one."_ An import that writes pages meets both sentences head-on, so A13 does
not call itself a reading of either; the honesty is the mechanism, as A1, A8 Part 2 and A12
established. And A11's surfaces were argued as wearing _"the same projection — `design.*` and
`theme.*`"_; a bundle that carries pages carries more than that, and the widening is argued below
rather than assumed.

#### What A13 authorises

1. **Export, a restatement of surface 5.** `sovrium design-system <config> --format bundle --pages
[--page <id>…] --output <dir>` adds a `pages/` tree to the bundle A11 already builds: per page, the
   page as Sovrium's own renderer draws it, its design tree (type, identity, variant, size, layout
   and content, each resolved to its token), and one node map holding everything that is not visual
   — bindings, `dataSource`, `visibility`, `i18n`, `interactions`, page `path` and `meta`, the
   provenance of every expanded reference, island markers, and a content hash per node. Without
   `--pages` the bundle is byte-identical to today's. Inside `adapters/`, the same pages are
   re-expressed per tool: a Claude Design canvas project, a `.penpot` file, a JSON document a
   Sovrium Figma plugin reads, and a JSON document a Sovrium Webflow Designer Extension reads.
2. **Import, a restatement of A12's command — no new verb.** `sovrium design-system import <path>
--pages [--from claude-design|penpot|figma|webflow|webflow-site] [--page <id>] [--dry-run |
--write]` reads what one of those tools produced — the canvas project's boards, a `.penpot` file,
   the plugin's or the extension's local JSON, or Webflow's own site-export zip — rebuilds each page's
   component tree from it against the export's node map, and writes the operator's config file. The
   ordinary watcher, or the next boot, applies it. That is all.
3. **Webflow tokens are not authorised here, because they need nothing.** A Webflow Variables
   adapter, out and back, is a new provider: on export it is a folder inside the bundle and a fixture
   under A11's own rule (_"Adding a provider adds a folder inside the bundle and a fixture, not a
   surface, and takes no amendment"_), and on import it is one more adapter under A12's bounds,
   unchanged. It is recorded here only because it ships in the same programme.

**What the import may change on a page**: the order of children and moves within the page; the
deletion of a node; a node's variant and size; a container's layout properties and their
`responsive.<breakpoint>` values, **on the token scale only**; literal content; and new nodes,
**kit components only**, which arrive unbound and are named in the report. Nothing else on a page is
the import's to write.

#### Why A12's reasons reach pages unchanged

A12 showed that A2's reason for refusing a round trip — _"an import path would be a config-mutation
transport with a file-upload for a front door"_ — does not reach an offline converter, on three
grounds. Each holds for pages without modification:

**It is D2's channel.** A page is configuration the operator writes in `app.yaml` or `app.ts` like
any other key. A converter that produces the page entry the operator would otherwise type is the
same class of act as `sovrium init`, `sovrium library add` and A12's token import.

**The front door A2 feared still does not exist.** No request body, no route, no port, no instance:
a local process the operator ran, reading a local file and writing a local file.

**It is not an editor, by [ADR-020](./020-monetization-free-selfhost-paid-hosting.md)'s own line.**
ADR-020 keeps the self-hosted product free of a visual or AI config editor **in the binary, in
`/_admin` and in the desktop shell**. The CLI is neither: no canvas, no picker, no preview to tweak,
no model, and the same input gives the same bytes. Pages make this the hardest of A12's three
grounds, because a page is drawn — so it is argued in full under _The Figma plugin and the Webflow
extension_ below rather than inherited.

#### Why A12 bound 6 can be restated for pages, and only for pages

Bound 6 refused components because a component is not the operator's page: a template
(`app.components`) is a definition every placement shares, a library block is the engine's own
markup, and a kit specimen is a rendering of the engine's component. Writing any of them back from a
drawing of **one** page would rewrite every other page that places it — an edit the drawing cannot
see and the operator did not make. **None of that is true of a page node.** It belongs to one page,
in the operator's file; its position, variant, layout and literal content are exactly what the
designer drew; and writing it back changes that page and no other. So bound 6 is restated for page
nodes and its reason is kept, in full, for everything it was written for: a template's definition,
a library block, and the content of any expanded reference are still never imported (below).

#### Bounds — each one a condition, not a preference

Bounds 1, 2, 3, 5, 7 and 8 are A12's, **word for word**, and apply to the page import as they apply
to the token import. Two clauses are added to them, and each is marked as an addition:

1. **Offline and local.** No network egress: the command reads a path, never a URL, and calls no
   provider API (no Figma REST, no Tokens Studio sync). No AI, no model, no key. _A13 addition: no
   Webflow API and no Penpot API either; the Figma plugin and the Webflow extension hand the CLI a
   local file, never a connection._
2. **Deterministic and idempotent.** Same input, same output bytes; a second `--write` with the same
   input changes nothing. _A13 addition: an export imported back with no edit — a null round trip —
   writes zero bytes._
3. **`--dry-run` writes nothing** and prints the `design` diff plus an unmapped report — every token
   it could not place, by name. Text styles outside the type ladder are reported, never invented.
   _A13 addition, for pages: the dry run prints the page diff and the page report — matched, moved,
   added, removed, refused, translation changes, and every value off the token scale (`offScale`),
   reported and never invented._
4. **It writes the config file and nothing else — restated.** For tokens, A12's text stands
   unchanged. For pages, the import writes **only the page entries of a YAML or JSON config, matched
   by page id**, or a `<id>.page.json` sidecar beside the TypeScript module that owns the page; when
   no sidecar exists yet it writes a new one and prints the line for the operator to add, exactly as
   A12 does for `design.json`. **It never edits a TypeScript file**, never writes a locale or i18n
   file — a change to `$t:` copy is reported as a translation change and never written — and never
   touches a node's bindings, `visibility`, `i18n` or `interactions`, nor the page's `path` or `meta`:
   all of them are kept from the export's node map. It never writes a database row, a draft, an
   overlay or a running `App`, and writes only beside the config it was pointed at.

   > **Amended 2026-12-27 by [ADR-273](./273-one-file-layout-and-changes-as-file-sets.md)**
   > (founder ruling, DEC-2173 A1.12: the layout rule applies to import and bundle too). For
   > an app whose root is `app.yaml`, a page the drawing adds (`--new-pages`, DEC-850) is written to
   > a file of its own, `config/pages/<name>.yaml`, and the list of pages gains one line. A page the
   > app already has is changed where it is written. `config/languages.yaml` is part of the
   > configuration, not a separate locale file, so the default-language entry of the DEC-786 note is
   > written there when the app keeps its languages there. Nothing outside the configuration is
   > written. A JSON root, a TypeScript config and the rest of this bound, as its later notes left
   > it, are unchanged.

5. **It decodes before it writes.** The result is validated against `AppSchema` first; a write that
   would fail `sovrium validate` is refused, with the finding.
6. **Components are never imported — restated for pages.** Page nodes may be imported. **Templates
   (`app.components`), library blocks and the content of an expanded reference are still never
   imported**: an edit inside one is refused, by name, and only the placement's own changes are kept
   (its move, its size, its deletion and its `$variable` values). A bundle's component kit is still
   an export. **An island's internals are never read**; only its box is.
7. **Never over HTTP, never in the console, never an MCP tool** on any transport. An import tool on
   the stdio config MCP is not authorised here: A8's write tools may already write a `design` key the
   operator's AI composed, and a converter wired into that channel is a separate decision.
8. **No env value, no secret, no table data** enters or leaves the conversion. _A13 addition
   (founder ruling Q2): an island or a data-bound node is drawn from a small **synthetic dataset
   shipped in the binary**, generated from the table schema and never from any instance's rows, so
   every export, for any app, draws its islands populated; the empty state remains the fallback only
   where the synthetic seed cannot type a field. No env value, no secret and no table data enters
   that seed. The node map carries binding **expressions** and the names they reference, never a
   value._

Three further bounds are new, and belong to pages alone:

9. **Node identity is an export-time attribute.** The attribute that ties a drawn node back to the
   page (`data-sovrium-id`) is emitted only when the renderer draws for an export; the production DOM
   and its snapshots are unchanged.
10. **Only kit components and token values come back.** A drawn layer that is not a kit component,
    or a value that is not on the token scale, is refused or reported — never approximated into the
    nearest thing that would validate. The import rebuilds the component tree and re-renders it; it
    never copies the designer's pixels.
11. **The Figma plugin and the Webflow extension are converters**, bounded under the next heading
    (founder ruling Q3). They build, tag, export and report. They may **highlight** the layers that
    carry off-scale values and **name the nearest token**, but they never change a layer. Snapping a
    layer to the scale, or any other change made on the designer's behalf, is refused until its own
    amendment.

#### The Figma plugin and the Webflow extension — why they are not a Sovrium editor

Figma and Webflow are reached through two small Sovrium packages: a Figma plugin and a Webflow
Designer Extension. Each builds the tool's frames or elements from the bundle's local JSON, tags them
with their node identity, and writes the tool's edited result back to the same JSON shape. Penpot
and Claude Design need neither — their files are open formats the CLI reads directly.

This is the place where ADR-020's line is genuinely tested, because these packages are Sovrium code
that puts Sovrium pages on a canvas where a person moves them. The argument, in A11's own words for
the token adapters: a bundle a designer edits in Figma _"is edited **in Figma**, on their machine,
never in Sovrium."_ It holds for pages on four conditions, and each is a condition of this
authorisation:

- **They run in the third-party tool, on the operator's machine, and never talk to an instance.** No
  Sovrium URL, no admin token, no share link, no request to a running app, no request to Sovrium.
  Their input and output are local files, and the CLI is the only thing that reads them.
- **They are not in the binary, in `/_admin` or in the desktop shell** — the three places ADR-020
  names. The canvas, its selection, its handles and its undo are the tool's; Sovrium supplies a
  conversion on each side of them, as A12 already accepted for tokens.
- **They edit nothing Sovrium-specific.** No panel for bindings, visibility, data sources,
  translations, interactions or a page's path and meta, which the export carries in the node map
  precisely so the tool never holds them. A control that sets any Sovrium property is an editor and
  stays refused. A helper that changes a drawing on the designer's behalf (snapping layers to the
  scale, for instance) is **refused until its own amendment**; the packages may only build, tag,
  export and report — which, per the founder's Q3 ruling, includes highlighting the layers that carry
  off-scale values and naming the nearest token, never changing a layer.
- **No AI and no model, and free.** They are operator-side compute in every part, so ADR-020 D1 does
  not merely allow them to be free — it requires it. They are not a step toward the hosted visual
  editor ADR-020 places in Sovrium Cloud: they save nothing anywhere but a file.

How the two packages are built, versioned, released and listed in the public changelog is a
toolchain decision outside this ADR; they sit outside the product paths the release reads, and
take their own decision there.

#### The bundle's readers — whether the list gains a surface

**It does not.** A12's reasoning treated an offline CLI as a restatement of an existing surface, and
the same holds here: the export is surface 5 with one more flag, and the import is A12's command with
one more flag. The `pages/` files carry a new manifest role (`page`) and are produced by the one
builder A11 requires, so they ride surfaces 12–15 — the archive, the manifest and per-file reads,
and their admin MCP read tools — without a route, a tool or a second serialiser. A route or a tool
**per page** would be a new surface, exactly as a route per provider is under A11.

**But the projection widens, and that must be signed, not assumed.** A2 bounded every one of these
surfaces to _"`design.*` and `theme.*` only"_. A bundle with pages also carries **the structure of
the operator's pages**: their tree, their paths, their literal copy, and, through the node map, the
names of the tables, fields and roles their bindings and visibility rules reference. None of that is
a secret, an env value or a row, so A2's redaction reasoning still finds nothing to mask — but it is
not "already visible to every anonymous visitor" either, since a page's visibility rules and
bindings never reach the public render. Two clauses follow; the founder signed (a) and refused (b)
(Q1, 2026-10-19):

- **(a) Surfaces 5 and 12–15 may carry `pages/`**, offline or behind the D4 admin guard. On the
  HTTP surfaces, pages are opt-in — a lens parameter, A2's and A11's precedent (_"a lens on one
  config, not a variant of it"_) — so that without it every surface answers the bytes it answers
  today.
- **(b) Surface 16, the share-reader archive, never carries `pages/` — refused until its own
  amendment.** It sits on A3's anonymous token, and A3 Part 2 made `design.*` and `theme.*` only a
  **condition** of that surface; that condition stands unwidened. Surface 16 serves the bundle
  without `pages/`. A later amendment that wanted pages on a share link would have to widen A3's
  confidentiality condition once more — the mint affordance stating, before the link exists, that the
  share publishes the structure of the app's pages, their copy and the names of the tables, fields
  and roles they reference — and argue it on its own.

#### What stays refused

Every form of page import that touches an instance: an upload route, a "import design" button in
`/_admin`, a drop target in the desktop shell, an HTTP or MCP import tool, a watched folder the
instance polls, and a plugin or extension that talks to a running app. A2's _"no export-then-reimport
round trip"_ **stands for all of them**. Pages on the share link (clause (b)) and a plugin or
extension that changes a layer on the designer's behalf (bound 11) stay refused, each pending its own
amendment. Writing a template's definition, a library block or a locale
file from a drawing stays refused — the last is the obvious next request, and it takes its own
amendment. An interactive importer — choose which changes to keep, preview, adjust — is an editor and
stays refused; the operator's diff tool and their git history are the review step, as A12 already
holds.

#### What A13 does not touch

D1, D3 and D4 stand unamended, as do A1 through A10. D2 is **read, not amended**, as A12 read it. A11
is applied, with the projection widening above as its only change; A12 is restated in bounds 4 and
6 only, and its other six bounds, its refusals and its contradiction check stand. A6's and A8's
_"no import path"_ bind the console and are untouched. Not granted and not withheld, because they
belong to the schema owners under D2 and to the implementation: the shape of the node map, the
design tree and the page report, how a node's identity is computed, each adapter's mapping, and the
optional `key` a node may carry (which is additive, so
[ADR-039](./039-config-stability-on-0x.md) D1 is not engaged).

#### Contradiction check

A12 bounds 4 and 6 are the contradiction, and they are met by restatement: each sentence is quoted,
its reason is named, and the page import is shown to sit outside that reason while every other case
it covers stays refused. A2's projection bound and A3 Part 2's condition are the second friction,
and they are met by a widening that is signed, not inherited — with surface 16 left on the
`design.*`-and-`theme.*` side, clause (b) having been refused. The draft's two other open frictions
are resolved by ruling: the parity datasets under `scripts/harness/` never shipped in the binary, so
islands draw from a synthetic seed moved into `src/` (Q2, bound 8); and a snap-to-scale helper in
the packages is refused pending its own amendment (Q3, bound 11). ADR-020's ban on a visual or AI config
editor is met in the CLI literally and in the two packages under four conditions, argued above
rather than asserted. [ADR-035](./035-documentation-co-located-with-code.md) is applied, not
engaged: each user-facing flag carries its fragment in its own commit.
[ADR-045](./045-shadcn-as-the-design-system.md) D12 is consistent with it: the import admits only kit
components, which are shadcn's anatomy, and writes no `design` key, so the console still declares
none. D2's prohibition on a runtime config-mutation transport is untouched on HTTP and nowhere
engaged, since nothing here runs inside an instance.

#### The bounded list restated — the list is the authorisation

A1 (the schema reflection, the env viewer) · A2 (1)–(5) · A3 (6) · A6 (7)–(8) · A8 (9)–(11) · A11
(12)–(16), each as A11's restatement gives them, with surface 5 restated again here for `--pages`,
surfaces 12–15 carrying the widened projection under clause (a), and surface 16 carrying none of it
(clause (b), refused). A12 restates A2's round-trip bound for an offline CLI, and A13 restates it again for pages,
on the same terms. A9, A10, A12 and A13 add nothing to the list. **A seventeenth surface is still not
covered and takes its own amendment.**

#### Clarification note to A13 (2026-10-20) — a placement's slot contents are the page's own nodes

**ACCEPTED — RATIFIED 2026-10-20 by the founder**, in the founder's conversation with the
programme coordinator on 2026-10-20, and written here by the owning agent at the
founder's explicit direction. The founder first approved the substance, with the chrome-templates
proposal of the "pages round trip" programme, then signed this text separately.

A13 and A14 are **not edited**: both stay as ratified on 2026-10-19, and from this signature A13 is
read as **A13 as corrected by A14 and clarified by its 2026-10-20 note**.

**What it clarifies, in one sentence.** A13 bound 6 says the content of an expanded reference is
never imported and only the placement's own changes are kept; it does not say whether the
components a page puts **into** a template's slots are that content or the page's own. They are the
page's own, and this note says so.

**Why it is a clarification and not a restatement.** Bound 6's reason, given under _Why A12 bound 6
can be restated for pages, and only for pages_, is that a template's definition is shared by every
placement, so writing it back from one page's drawing rewrites pages the drawing cannot see. The
components in a slot are not shared: they are written in the page's own entry, under the
placement's `children` or `slots.<name>`, expanded on the page's path and read in the page's scope,
and writing them back changes that page and no other. They therefore sit on the **page-node** side
of bound 6, by its own reason. What the note reverses is not a bound but an implementation
sentence: the page export's projection (`src/application/use-cases/admin/design-system-page-projection.ts`)
states that slots _"are not tree nodes in this version"_. That was a choice of the first version,
never a bound of A13, and this note is what lets it change.

1. **Slot contents are tree nodes.** The components a template placement fills its slots with —
   its default `children` slot and each named `slots.<name>` — are the page's own nodes. They take
   path ids `…/children/<i>` and `…/slots/<name>/<i>` below the placement, appear in the export's
   design tree and node map as editable tree nodes, and are importable under A13's page rules
   exactly as any other page node is: the same moves, deletions, variants, sizes, token-scale
   layout, literal content and new kit components, and the same refusals. Slot content leaves the
   placement's content hash and is covered by its own nodes' hashes.
2. **The template's own drawn nodes stay locked — bound 6 unchanged.** Everything the template
   itself draws around its slots has no id, is covered by the placement's hash, and is refused by
   name when edited, as today. A template declaring `render: 'transparent'` changes the HTML
   attributes its expansion stamps and nothing else: it is still a placement, still
   `locked: 'template'`, still refused for an edit inside it.
3. **Structured inputs of kind `json` are read-only on import in this version.** A placement's
   text, number and boolean inputs stay importable as bound 6 already allows (_"its `$variable`
   values"_). A value given to an input of kind `json` has no single drawn text a design tool could
   map back, so an edit to anything drawn from one is **refused like an edit inside the template**,
   by name, and the value is kept from the export's node map. Letting a `json` input round-trip
   takes a later note.

**What it does not touch.** Every other bound, ruling and refusal of A13 and A14 stands. The note
authorises no schema: whether templates gain `render`, `inputs` or named `slots` is the schema
owners' under D2 and [ADR-039](./039-config-stability-on-0x.md), and the note only fixes how A13
reads them if they do. No surface is added to the bounded list.

#### Amendment note to A13 (2026-10-20) — a `$t:` edit writes the default language; a single text input is the placement's (DEC-786)

**ACCEPTED — founder ruling, 2026-10-20**, recorded in
[DEC-786](../../user-stories/decisions.md): A13 bound 4 is amended so that a `$t:` edit writes the
default-language entry and reports the other languages as `needsTranslation`, and an edit of a
template's input is written as `vars.<input>`. The text below is DEC-786's.

As with the clarification note above, **A13's own text is not edited**: it stays as ratified on
2026-10-19, and from this ruling A13 is read as **A13 as corrected by A14, clarified by its
2026-10-20 note and amended by this note**. Where this note and A13's bounds disagree, this note
governs.

**Why.** Importing the console's own Claude Design canvas refused nearly every board for one of two
reasons: a retitle of `$t:` copy (bound 4: reported, never written) and an edit to a template's
`bodyClass` input (refused as an edit inside a template). A refusal report meant to be a worklist
could not be one, and the console is all `$t:` copy.

1. **Bound 4, as amended 2026-10-20 (founder ruling, DEC-786).** In the sentence _"never writes a
   locale or i18n file — a change to `$t:` copy is reported as a translation change and never
   written —"_, the clause between the dashes is replaced with: _"— a change to `$t:` copy is
   written to the **default language's** entry for that key, and to no other: in
   `languages.translations.<default>` of a YAML or JSON config, or in the page's `<id>.page.json`
   sidecar for a TypeScript config (never a TypeScript file, never a separate locale file). The page
   keeps the key, never the drawn text. Every other language holding the key is listed in the
   translation change's `needsTranslation` and is never written, because a translation is written by
   a person who reads that language, never guessed; the change also names the language it wrote
   (`written`). A key the default language does not hold is reported and not written —"_. The rest
   of bound 4 stands: the import still never edits a TypeScript file and never writes a separate
   locale or i18n file.
2. **Bound 3, its page report extended.** The page report's _"translation changes"_ reads
   _"translation changes, each with the language written and the languages left to translate"_.
3. **Bound 6, clarified 2026-10-20 (founder ruling, DEC-786; no change to its scope).** After _"only
   the placement's own changes are kept (its move, its size, its deletion and its `$variable`
   values)"_, read: _"A drawn value that is **exactly one text input** of the placement — a class
   list that is `$bodyClass`, a heading that is `$heading` — is that placement's `$variable` value,
   not the template's definition: an edit to it is written as `vars.<input>` on the placement.
   Anything else inside the template, including a value that combines an input with other text and a
   value drawn from a structured (`json`) input, is still refused, by name."_ This is the founder's
   confirmed reading of the bound as written, consistent with item 3 of the clarification note above.

**What it does not touch.** Every other bound, ruling and refusal of A13, A14 and the clarification
note stands. Writing every language's entry was considered and rejected: a machine-written
translation is a guess. No surface is added to the bounded list.

#### Amendment note to A13 (2026-10-23) — the Claude Design canvas carries the page's rules, and the import writes their edits back (DEC-816, DEC-817)

**ACCEPTED: the founder signed DEC-817 on 2026-10-22, and DEC-816 the same day**, with the
recommended answers recorded in [DEC-817](../../user-stories/decisions.md) and
[DEC-816](../../user-stories/decisions.md). DEC-817 decision 3 reads: _"Rules travel as
`data-sovrium-*` attributes in the config's own JSON shape"_, and the import writes their edits back.
That signature is what this note records. The owning agent wrote it after the behaviour shipped, to
bring A13's text in line with it.

As with the two notes above, **A13's own text is not edited**. It stays as ratified on 2026-10-19,
and from this note it is read as **A13 as corrected by A14, clarified by its 2026-10-20 note,
amended by its DEC-786 note and amended by this note**. Where this note and A13's bounds or
conditions disagree, this note governs.

**Why.** A13 kept everything that is not visual in the node map, _"precisely so the tool never holds
them"_. Under that rule, an iteration on a canvas could change how a page looks but never what it
does. A designer, or an agent working on the canvas, could not move a visibility rule, point a list
at another table or retarget a button: each of those had to be redone by hand in the config after
the import.

1. **What the canvas carries.** On the **Claude Design adapter only**, each drawn node that has a
   rule carries it as an attribute holding the config's own JSON, never a second grammar:
   - `data-sovrium-bind`: the binding token, such as `$record.title`.
   - `data-sovrium-visible`: the node's `visibility`.
   - `data-sovrium-source`: its `dataSource`.
   - `data-sovrium-form`: its `formRef`.
   - `data-sovrium-href`: on a button, the page its `navigate` action opens.

   The Figma and Penpot files still carry none of these, and the Figma plugin and the Webflow
   extension still have no panel for any of them. A13's condition that those packages _"edit nothing
   Sovrium-specific"_ stands for them unchanged. For the Claude Design canvas it is replaced, because
   no Sovrium code runs there: the attributes are text in a local file, and the tool holds them the
   way an editor holds a YAML file.

2. **Bound 4, as amended 2026-10-23 (DEC-817).** The clause _"and never touches a node's bindings,
   `visibility`, `i18n` or `interactions`, nor the page's `path` or `meta`: all of them are kept from
   the export's node map"_ is replaced with this text:

   > A node's binding, `visibility`, `dataSource`, `formRef`, and its button's `navigate` target are
   > written back from the edited `data-sovrium-*` attribute of a Claude Design board, and from
   > nowhere else. A node's `i18n` and `interactions` and the page's `path` and `meta` are never
   > written, and are kept from the export's node map. A rule that comes back with no edit is not a
   > change.

   The rest of bound 4, as the DEC-786 note left it, stands. For a TypeScript config, a rule edit
   follows the same literal-in-place rule as any other edit (DEC-817 decision 2): an edit with no
   literal to rewrite is refused with the file and line where the value is computed, unless
   `--sidecar` is used.

3. **The refusals a rule edit meets.** Each one is reported by name and writes nothing:
   - A rule naming a table, field, form or page the config does not declare is refused, **and
     nothing is written**.
   - The text a bound node draws is a sample and is never read as copy. An edit to that text is
     refused and the binding stays.
   - A `$env` reference stays a reference, so an attribute can never introduce an env value. Bound 8
     holds for the attributes as it holds for the node map: they carry expressions and the names
     those expressions reference, never a value.
   - Bound 5 judges the result: the attributes are the config's own JSON, so `sovrium validate`
     judges each rule read back, together with the whole config, before any byte is written.
4. **Bound 3, its page report extended.** The page report names each rule written back or refused,
   and its reason. The guide shipped on the canvas (`project/SOVRIUM.md`, DEC-817 decision 4) is
   generated from the same tables of carried, kept and refused that the import applies, so it cannot
   drift from what the import does.
5. **The prototype plays the rules; it does not grant them (DEC-816 decision 4, DEC-848).** The
   stateful prototype (`--prototype=app`, Claude Design only) is played as one role, and it applies
   that role's rules exactly as the app would. It uses the engine's own read-access plan, the same one
   the records API uses, resolved for each role:
   - A table the role may not read draws no row.
   - A row rule keeps only the rows it admits.
   - A field the role may not read is left out.
   - A form or button whose write the table refuses to that role creates or changes nothing.

   DEC-848 fixes the refusal as either of two shapes, with the same outcome: the control is not
   offered, or it is offered and writes nothing. Either way, no row changes and no record view
   opens. The prototype's store holds the export's seed, never an instance's rows (bound 8 and
   DEC-816 decision 1). A submission goes to its `onSuccess` board and never makes a real request.
   Playing a rule on the canvas is a drawing of the config, so it adds no transport and no
   surface.

**Contradiction check.** Two sentences meet this note directly, and both are replaced by the text
quoted above:

- Bound 4's _"never touches a node's bindings"_.
- The plugin condition's _"which the export carries in the node map precisely so the tool never
  holds them"_. It is replaced for the Claude Design canvas only.

The reasons A13 gave for the page import still reach a rule edit, unchanged:

- **It is still D2's channel.** A rule is configuration the operator writes in their file.
- **It is still offline, local and deterministic.** Bounds 1, 2 and 7 are untouched.
- **It is still no editor by ADR-020's line.** No Sovrium code runs on the Claude Design canvas, and
  the binary, `/_admin` and the desktop shell gain nothing.

A12's and A13's refusals all stand: templates, library blocks, an expanded reference's content,
locale files, the share link (clause (b)), an interactive importer, and anything over HTTP or MCP.

**What it does not touch.** Every other bound, ruling and refusal of A13, A14 and the two earlier
notes stands. The note authorises no schema and adds no surface to the bounded list. Figma and
Penpot carrying rules ("Figma and Penpot follow", in DEC-817 answer (b)) takes a later note. The
reason is that those packages are Sovrium code on the canvas, so the plugin condition this note
leaves standing for them must be argued again for them. Importing a board as a **new** page
(`--new-pages`) writes a page entry that no page id matches. That is outside bound 4 as restated
here: DEC-850 decides it, and the amendment of 2026-12-27 under bound 4 says which file the page is
written to.

### A14 (2026-10-19) — `sovrium import` migrates an app out of another tool: one fetch, then an offline conversion (widens A12 bound 4, restates A12 bound 8 for the data part, corrects A13 for Webflow; reads D2 and ADR-020)

**ACCEPTED — RATIFIED 2026-10-19 by the founder**, in answers given in the founder's conversation
with the migration programme's coordinator and written here by that
coordinator at the founder's explicit direction, after the
owning agent's attempt was refused because the signature had reached it only second-hand. The pages
programme reviewed its folded-in section and the A13 corrections and approved them unchanged. The
answers below settled the open points the draft left; the text that follows already carries them.

> **Q1 — Should automations that convert with no TODO be imported enabled?** No: all are imported
> disabled. Bound 13 below carries it.

> **Q2 — How should personal data in seed files be handled?** In a gitignored location: the data goes to `seed/import/`, which the importer adds to `.gitignore`. Bounds 4
> and 8 and item 3 below carry it.

> **Q3 — Where should `sovrium import fetch` write the snapshot?** In `.sovrium-imports/`, because
> `.sovrium/` is the instance's own data directory. Bound 11 below carries it.

> **Ratified 2026-10-19 by the founder.** A14 is in force: `sovrium import` is authorised under the
> bounds below, A12 bound 4 is widened and bound 8 restated for the data part in the one respect each
> names, and A13 reads as corrected by A14 in the places listed under _Where A14 amends A13_.

It was drafted on 2026-10-19 from the founder's rulings of the same day for two programmes that share
it: the `sovrium import` migration programme (tables, data, automations and forms) and the pages
round-trip programme (pages migrated from another tool's export). It is **one** amendment, signed
**once**: the founder's signature on A14 authorises both parts and, in the same act, the correction
to A13's signed text recorded under _Where A14 amends A13_ below. Both programmes hold their code
behind it: no `fetch` code, no source fetcher and no page-migration converter is written before it is
signed. The founder's rulings on the points the draft left open are recorded at the end, under
_The founder's rulings on the open points_.

**What changes, in one sentence.** A12 lets a design tool's tokens come back as the operator's file
and A13 lets the operator's pages make the round trip; A14 lets an operator **leave** another tool —
a no-code base, an automation platform, a form builder or a site builder — by turning what that tool
holds into Sovrium configuration and seed files, through one read-only fetch and one offline,
deterministic conversion.

**This is a new surface, a widening of one bound, a restatement of another and a correction of a
signed amendment, and it says so.** A12 bound 1 reads _"Offline and local. No network egress: the
command reads a path, never a URL, and calls no provider API"_; a migration has to read Airtable's
or Notion's API, because some of those tools offer no export file at all. A12 bound 4 reads _"It
writes the config file and nothing else — only the `design` key of a YAML or JSON config, or a new
sidecar `design.json` beside a TypeScript one … It never edits a TypeScript file, never writes a
database row"_, and A13 restated it for pages as _"only the page entries of a YAML or JSON config,
matched by page id"_; a migration writes tables, automations, connections, env declarations and
forms, and pages no config yet holds. A12 bound 8 reads _"No env value, no secret, no table data
enters or leaves the conversion"_; a migration exists to carry the operator's own records across. Each
sentence is met head-on below, none is called a reading of itself, and the honesty is the mechanism,
as A1, A8 Part 2, A12 and A13 established. A13 is corrected in the places it names Webflow, and the
correction is listed place by place rather than left to inference.

#### What A14 authorises

1. **A new top-level verb, `sovrium import` — A14's own surface.** A13's _"no new verb"_ was said of
   the page round trip, which rides A12's `sovrium design-system import`; it never bound a migration,
   and A14 does not borrow `design-system import` for one. `design-system import` stays exactly what
   A12 and A13 made it — offline, round-trip only, its bounds untouched — and `sovrium import` is the
   one place a migration happens:

   ```
   sovrium import fetch <source-uri> [--out <dir>] [--token-env <VAR>] [--only …]
   sovrium import <snapshot | file | dir> [--from <tool>] [--only …] [--dry-run | --write] [--apply]
   sovrium import <source-uri> --write --apply      # fetch, then convert, then seed
   ```

   The flags, the source URIs and the per-tool defaults are the implementation's and the docs'
   (ADR-035); what A14 governs is the two-stage shape and the bounds below.

2. **Two stages, with the network on one side of a folder and nothing on the other.**

   - **`sovrium import fetch` is the only network egress in the whole command**, and the only one
     this amendment authorises. It is CLI-only and read-only: it reads the source tool's API — the
     tables, records, attachments, automation definitions and form definitions and responses that
     API exposes — with a token read **only** from an environment variable, and writes a **local
     snapshot folder**: `snapshot.json` (the tool, its API or export version, the export kind, the
     fetch time, the source ids, a content hash per file), `raw/` (what the API returned, or the
     export file the operator supplied, **byte for byte untouched**), and `assets/` (attachments,
     downloaded during the fetch because the tools' file URLs expire). An export file the operator
     already holds (`.csv`, `.xlsx`, `.zip`, `.json`) skips the fetch: the file already is the
     snapshot.
   - **The conversion is offline and deterministic, with no AI.** It reads the snapshot and nothing
     else, maps it through committed mapping tables, and writes the operator's files. The same
     snapshot gives the same bytes, every time, so a team can rehearse the migration on a snapshot
     and then cut over.

3. **The data, automations and forms part** — the conversion may write, beside the config it was
   pointed at: new `tables[]`, `automations[]`, `connections[]`, `env[]` and `forms[]` entries in a
   YAML or JSON config, or sidecars and printed import lines beside a TypeScript one; and **seed
   files** — `seed/import/<table>.yaml` or `seed/import/<table>.jsonl`, plus `seed/import/assets/` —
   holding the operator's own records and form responses in the format `sovrium seed` already reads.
   `seed/import/` is **gitignored**: the importer adds it to the project's `.gitignore`, so the
   operator's data stays out of the repository unless they move it there themselves. `--apply`
   runs the existing `sovrium seed` on what was written, and nothing else.

4. **The pages part** — pages migrated from another tool's **export file**, as new pages only, under
   the section folded in below from the pages programme.

**What a migration may not decide.** Whatever the mapping tables do not cover — an automation step
with no Sovrium action, a formula that does not translate, a field type with no equivalent, a code
step, a foreign expression — is written into a **versioned report** as a TODO, quoting the original,
and never guessed. The report is the hand-off: the operator works through it themselves, or gives it
to their own AI over the desktop's stdio config MCP (A8), which writes their file as it already may.

#### Why A12's reasons reach the conversion unchanged

A12 showed that A2's reason for refusing a round trip — _"an import path would be a config-mutation
transport with a file-upload for a front door"_ — does not reach an offline converter, and A13 showed
the same for pages. Each ground holds for a migration:

**It is D2's channel.** Tables, automations, connections and forms are configuration the operator
writes in `app.yaml` or `app.ts` like any other key, and seed files are the format the operator
already writes by hand for `sovrium seed`. A one-shot converter that produces the entries and the
seed the operator would otherwise type is the **same class of act as `sovrium init` and
`sovrium library add`** — which [ADR-035](./035-documentation-co-located-with-code.md) records as
_"not a config-mutation transport"_ — and as A12's token import. `sovrium init` scaffolds a config
and its seed from a template; `sovrium import` scaffolds them from the tool the operator is leaving.

**The front door A2 feared still does not exist.** No request body, no route, no port, no instance.
The conversion is a local process reading a local folder and writing local files. The fetch adds a
network connection, and its direction is the point: it goes **out** from the operator's machine to a
tool the operator already uses, with the operator's own token, and it brings bytes **into a folder**,
never into an instance. Nothing reaches a running app's configuration by it; on HTTP, **D2 stays
literal and complete**.

**It is not an editor, by [ADR-020](./020-monetization-free-selfhost-paid-hosting.md)'s own line.**
ADR-020 keeps the self-hosted product free of a visual or AI config editor **in the binary, in
`/_admin` and in the desktop shell**. `sovrium import` has no canvas, no picker, no preview to tweak,
no choice to make interactively and no model in the loop; it decides nothing its input did not state,
and it reports what it could not place instead of choosing for the operator. It runs once per
migration, not as a way of working on an app. And it is operator-side compute in every component, so
ADR-020 D1 does not merely allow it to be free — it requires it.

#### Why A12 bound 1 can be relaxed for one stage, and only for that stage

Bound 1 refused the network for two reasons it implies rather than states: a converter that reaches
a provider is no longer reproducible from its input, and a converter that holds a provider's
credentials becomes a sync — a standing connection between Sovrium and someone else's system. The
two-stage shape keeps both reasons whole. The conversion still reads a path, never a URL, and is
reproducible from the snapshot alone; the fetch is a separate, explicit step that produces an
inspectable folder and then ends, holding nothing — no token persisted, no cursor kept alive, no
schedule, no second run implied. It is the operator's **export button**, pressed by a CLI for the
tools that have none. So bound 1 stands word for word for the conversion, and the fetch is bounded
below on its own terms.

#### Why A12 bound 8 can be restated for the data part, and only for the operator's own data

Bound 8 kept instance data out of a **design** conversion, because tokens and pages never need it and
a design file is something an operator shares. A migration's records are a different object: they
are the operator's own data, held today in a tool they are leaving, and carried into **their own**
repository's seed folder — the gitignored `seed/import/`, beside the one they already author by
hand. Nothing here reads a Sovrium instance's
rows, and nothing writes one: the importer writes files, and the rows are written later, by the
existing `sovrium seed`, only when the operator asks with `--apply`. So bound 8 is restated for this
part's scope — foreign data into seed files, never into the config — and kept word for word for
everything it was written for: no env value and no secret enters or leaves the conversion, and the
pages part carries no table data at all (its own bound 8, below).

#### Bounds on the data, automations and forms part — each one a condition, not a preference

Bounds 1, 2, 3, 5 and 7 are A12's, **word for word**, and bind the **conversion** stage — every
`sovrium import` run except `fetch` itself, and the conversion half of the one-command path. Where a
clause is added to one of them it is marked as an addition, as A13 did:

1. **Offline and local.** No network egress: the command reads a path, never a URL, and calls no
   provider API (no Figma REST, no Tokens Studio sync). No AI, no model, no key. _A14 addition: this
   binds the conversion. The one network step is `sovrium import fetch`, bounded by 9 and 10 below;
   the one-command path runs it first and converts the snapshot it wrote, so its conversion half
   reads a path like every other._
2. **Deterministic and idempotent.** Same input, same output bytes; a second `--write` with the same
   input changes nothing. _A14 addition: the input is the snapshot; a re-run of `--write --apply` on
   the same snapshot changes no file and no row._
3. **`--dry-run` writes nothing** and prints the `design` diff plus an unmapped report — every token
   it could not place, by name. Text styles outside the type ladder are reported, never invented.
   _A14 addition, for the data part: the dry run is the default, and prints the migration report —
   created, mapped, degraded (a lossy mapping, with its reason), TODO (unmappable, the original
   quoted) and never importable — plus the env names to set, the connections to authorise and the
   automations imported, every one of which lands disabled (bound 13). `--dry-run` and `--write` together are refused._
4. **It writes the config file, its sidecars and seed files, and nothing else — widened.** For tokens
   and for the page round trip, A12's and A13's text stand unchanged. For a migration the conversion
   may write **new** `tables[]`, `automations[]`, `connections[]`, `env[]` and `forms[]` entries in a
   YAML or JSON config; for a TypeScript config, sidecars (`tables/<id>.table.json`,
   `automations/<name>.automation.json` and the like) and the import lines printed for the operator
   to add; and seed files — `seed/import/<table>.yaml` or `seed/import/<table>.jsonl`, and
   `seed/import/assets/`, in a folder the importer adds to `.gitignore`. An
   `env[]` entry declares a **name**, never a value. A new entry whose name collides with one the
   config already holds is refused and reported, never merged or overwritten. **It never edits a
   TypeScript file**, never writes a database row, a draft, an overlay or a running `App`, and writes
   only beside the config it was pointed at. `--apply` hands what was written to the existing
   `sovrium seed`; the importer itself writes no row.

   > **Amended 2026-12-27 by [ADR-273](./273-one-file-layout-and-changes-as-file-sets.md)**
   > (founder ruling, DEC-2173 A1.12: the layout rule applies to import and bundle too). For
   > an app whose root is `app.yaml`, each new table, automation, connection and form, and each page
   > the migration adds, is written to a file of its own, `config/<key>/<name>.yaml`, and its list
   > gains one line. `env[]` entries stay in `app.yaml`. A new entry whose name the config already
   > holds is still refused; a file the app does not use that already has the name is left alone,
   > and the new one takes the next free name. The seed files are unchanged, and nothing else is
   > written outside the configuration. A JSON root, a TypeScript config and the rest of this bound
   > are unchanged.

5. **It decodes before it writes.** The result is validated against `AppSchema` first; a write that
   would fail `sovrium validate` is refused, with the finding. _A14 addition: the whole migrated app
   — tables, automations, forms and pages together — is decoded once, before any file is written._
6. _Not engaged by this part._ A12's bound 6 governs components; the data part writes none, and the
   pages part keeps it in full (its bound 4: templates and library blocks are never created or
   imported).
7. **Never over HTTP, never in the console, never an MCP tool** on any transport. An import tool on
   the stdio config MCP is not authorised here: A8's write tools may already write a `design` key the
   operator's AI composed, and a converter wired into that channel is a separate decision.
8. **No env value and no secret enters or leaves the conversion — restated for the data part.** The
   operator's **own foreign data** — the records and the form responses held in the tool being left —
   may enter **seed files only** — the gitignored `seed/import/` — never the config and never a
   tracked file. No instance's rows are read. The conversion writes
   no row; `--apply` only chains the existing `sovrium seed`, which writes rows as it does today and,
   as it does today, starts no automation and sends no webhook. A collaborator becomes a `user` value
   and an entry in the seed's users file: no password is set and no invitation is sent.

Six further bounds are new, and belong to this part:

9. **The fetch is the only egress, and it is read-only.** It reads the source tool's documented
   read endpoints — or, for a self-hosted tool, the host the operator named in the source URI — plus
   the attachment URLs those endpoints returned, and nothing else. It never writes, deletes or
   triggers anything in the source tool, never registers a webhook there, and never opens a
   connection to a Sovrium instance or to Sovrium. Every request carries a timeout and honours the
   source's rate limits and `Retry-After`. A source read over a database connection rather than
   HTTP — Retool Database over Postgres — is bound the same way: read-only, the named host only, and
   its connection URL taken from the environment like a token (bound 10).
10. **The token lives in the environment, and nowhere else.** It is read only from the environment
    variable the operator names (or that tool's default name), and it is **never written** — not to
    the snapshot, not to the config, not to a seed file, not to the report, not to a log line. A
    connection the migrated automations need arrives as a `connections[]` entry and an `env[]`
    **name**; the operator sets the value, as for any connection today.
11. **The snapshot is the boundary, and it is kept as it was received.** The conversion reads only
    the snapshot; `raw/` holds the API's responses or the operator's export file untouched, so a
    conversion can be replayed and audited against the exact bytes it read. The snapshot is written
    by default to `.sovrium-imports/<tool>-<timestamp>/` in the project root — a folder the importer
    adds to `.gitignore`, deliberately a sibling of `.sovrium/` (`SOVRIUM_DATA_DIR`) and never inside
    it — and `--out` overrides the location. It is never written into the instance's data directory
    nor to any path an instance reads or serves.
12. **One mapping table per source, and nothing outside it.** A source field type, automation step,
    trigger, form question or expression becomes a Sovrium one only through that source's committed
    mapping table. A source type the table does not hold is kept as text with its values and
    reported; a formula that does not translate becomes a field holding its last computed values,
    with the original formula quoted in the report; a code step becomes a stub keeping the original
    source as a comment, marked TODO. **Nothing is approximated into the nearest thing that would
    validate.**
13. **Every imported automation arrives disabled.** Each one is written with its `enabled` flag off,
    whether or not it holds a TODO, and named in the report; one with an unmapped step, trigger or
    expression is marked as such. It runs only after the operator has reviewed it in their file, set
    its connections and switched it on, so no migrated automation acts on the first boot against data
    that was just seeded.
14. **No surface but the CLI.** No upload route, no import screen or button in `/_admin`, no drop
    target or wizard in the desktop shell, no HTTP or MCP import tool on any transport, no watched
    folder an instance polls, and no scheduled or repeated fetch. A migration is run by the operator
    from a shell, once per migration. A guided import in the desktop shell takes its own amendment.

#### Pages — migrated from another tool's export, as new pages only

**What this part authorises.** `sovrium import` (the migration verb this amendment authorises) also
reads the **pages** of an app built in another tool, from an **export file the operator downloaded
from that tool**, converts them into Sovrium page entries, and writes them into the operator's config
alongside the rest of the migrated app. The ordinary watcher, or the next boot, applies them. Three
sources are authorised, each against format facts pinned under
`scripts/baselines/design-system-adapters/<provider>/<version>/facts.md`:

1. **Webflow — the site-export ZIP** (`webflow/2.2.2`). Webflow offers site export on paid Workspace
   plans only, and it is the only Webflow page input.
2. **Retool classic — the ToolScript ZIP** (`retool/classic-2026-10-19`), from a self-hosted
   instance at 3.6.0 or later. Retool's JSON app export is **not** a source, because its schema is
   undocumented and a converter written against a guess is a converter that silently drops nodes.
   New-style Retool apps are React source code, not a page description, and are out of scope.
3. **Notion — the workspace or page export ZIP** (`notion/2026-10-19`). HTML is the primary input;
   the Markdown and CSV export is the secondary one, read when the HTML is absent.

**Deferred, not refused: Airtable Interfaces** (`airtable-interfaces/2026-10-19`). Airtable offers no
file export of an Interface, and its metadata API does not describe Interfaces, so there is nothing
to convert. Its tables migrate under this amendment's data part; its Interfaces wait until a file
exists, and adding one then is a new source under the rule below, not a new amendment.

**Why A13's argument reaches this, and where it stops.** A13 showed that a page written into the
operator's file by a local converter is D2's channel, has no front door, and is not an editor. All
three hold here, and more simply: there is no canvas on Sovrium's side at all, no plugin, no
extension, and no return trip. The page was edited in the other tool, before the operator decided to
leave it; Sovrium converts the result once. What A13 does **not** carry over is its merge: A13 writes
changes back onto pages the operator already has, matched by identity, and a migration has no
identity to match — the foreign tool never saw a Sovrium node. So a migrated page is always a **new**
page, and the converter is a different function (`planMigratedPages`) that shares A13's mapping
discipline and none of its merge (`planPageMerge` is never called).

#### Bounds on page migration — each one a condition, not a preference

A12 bounds **2, 3, 5, 7 and 8** hold for the page conversion as written: it is deterministic and
idempotent; `--dry-run` writes nothing and prints the report; the whole result is decoded against
`AppSchema` before anything is written; it is never over HTTP, never in the console, never an MCP
tool; and no env value, no secret and no instance data enters or leaves the page conversion. A12
**bound 1** holds for pages in full: the page conversion reads local files and never uses the
migration's egress. In addition:

1. **Export files only, never a connection.** A page input is always an export file the operator
   downloaded from the source tool. The migration's single network seam (`fetch`) is **never used
   for pages** — not to read a page, not to resolve an asset, not to follow a link. The snapshot
   keeps the export untouched under `raw/`, so the conversion can be replayed and audited against
   the exact bytes it read.
2. **New pages only.** A migrated page is written as a new page entry with fresh node `key`s. It is
   never merged into, matched against, or written over an existing page; a page id that collides
   with one already in the config is refused and reported, never overwritten.
3. **Foreign bindings are never translated.** A Retool `{{ }}` expression, a Webflow CMS binding, a
   Notion inline database or mention: none of them is rewritten into a Sovrium binding. The node
   arrives **unbound**, and every expression it carried is listed in the report, verbatim, with the
   node it sat on. Binding a migrated page to data is the operator's act, in their file.
4. **One mapping table per source, and nothing outside it.** A foreign component becomes a kit type
   only through that source's committed mapping table. A component the table does not map, or a value
   off the token scale, is **reported and never approximated** into the nearest thing that would
   validate. Templates (`app.components`) and library blocks are never created or imported by the
   migration.
5. **Structural parity only.** A migrated page is held to the source on structure — node types,
   their ranks and their counts — and never on pixels. The source tool's rendering is not Sovrium's,
   and a pixel comparison would reward exactly the approximation bound 4 refuses.
6. **Forms are extracted, not answered.** `planMigratedPages` returns, beside the pages, a list of
   extracted forms (`forms: ExtractedForm[]`): each with a stable source id, a deterministic name
   slug, its fields, its action, its redirect and its messages — and **no responses**. The data part
   of this amendment emits the corresponding `forms[]` entries, and the responses table and its seed;
   the page's `form` node references its form **by name**. The whole migrated app — pages, forms and
   tables together — is decoded once before any write, and a page whose form reference does not
   resolve is refused, with the finding.

#### What stays refused, for pages

A page migrated from a live connection to the source tool; an Interface rebuilt from Airtable's API;
a page merged onto, or overwriting, one the operator already has; a foreign binding translated into a
Sovrium one; a component or a value the mapping table does not hold, approximated into one it does;
a pixel-parity target; a template or library block created by the migration; and any page import
over HTTP, in `/_admin`, in the desktop shell, or as an MCP tool. Writing locale files from migrated
copy remains outside this amendment, as it is outside A13; it takes **a later amendment**.

#### A correction to A13 — Webflow is import-only

A13 as ratified on 2026-10-19 lists Webflow in its round trip: a Webflow Designer Extension, a
Webflow page adapter in the bundle, and `--from webflow|webflow-site` on `sovrium design-system
import --pages`. The pinned facts (`webflow/2.2.2`) do not support that shape, and **this amendment
removes Webflow from A13's round trip**:

- **No Webflow Designer Extension** is authorised, and the bundle carries **no Webflow page export**.
- `sovrium design-system import --pages` accepts **no** `--from webflow` or `--from webflow-site`.
  Webflow pages reach Sovrium **only** through `sovrium import`, from the site-export ZIP, as new
  pages under the bounds above.
- **Webflow tokens are import-only too**: they are read from the site export's CSS custom properties
  through the existing CSS token importer A12 already authorises. No Webflow token adapter is added
  to the bundle's `adapters/`.

A13's other three tools — Claude Design, Penpot and Figma — and every bound, ruling and refusal it
carries are untouched by this correction. A13's argument for the two packages now applies to the
Figma plugin alone.

#### Where A14 amends A13 — place by place

A13's own text is **not edited**: it stays as the founder ratified it on 2026-10-19, and is read as
**A13 as corrected by A14** from the moment A14 is signed. The founder's signature on A14 is the
signature for these corrections; nothing else in A13 moves.

1. **The Webflow correction** (the section _A correction to A13 — Webflow is import-only_ above)
   amends A13 in exactly these places:
   - **_What A13 authorises_, item 1** — the bundle's `adapters/` re-express pages for Claude Design,
     Penpot and the Figma plugin. _"a JSON document a Sovrium Webflow Designer Extension reads"_ is
     struck.
   - **_What A13 authorises_, item 2** — the `--from` list of `sovrium design-system import --pages`
     reads `claude-design|penpot|figma`. `webflow` and `webflow-site` are struck, as are _"the
     extension's local JSON"_ and _"Webflow's own site-export zip"_ among the inputs.
   - **_What A13 authorises_, item 3** — withdrawn in full. No Webflow Variables adapter is added,
     out or back; Webflow tokens reach Sovrium only through A12's existing CSS token importer, from
     the site export's custom properties.
   - **The heading _The Figma plugin and the Webflow extension — why they are not a Sovrium
     editor_** and the section under it read for **the Figma plugin alone**. Its four conditions
     stand unchanged and bind that one package; wherever A13 says _"the two packages"_ — in that
     section, in its paragraph on how the packages are built and released, and in its contradiction
     check — read _"the Figma plugin"_.
   - **Bound 11** reads _"The Figma plugin is a converter"_; its terms — build, tag, export and
     report, highlight and name the nearest token, never change a layer, snapping refused until its
     own amendment — are untouched.
   - **Bound 1's A13 addition** — _"no Webflow API and no Penpot API either"_ — **stands for
     `sovrium design-system import`**, which still calls no provider API of any kind; _"and the
     Webflow extension"_ is struck from its second clause. It does not reach `sovrium import fetch`,
     a different verb, which A14 bounds 9 and 10 govern: `fetch` may read Webflow's Data API for CMS
     collections, their items and the site's form webhooks, and **never for pages** (page bound 1
     above).
   - **_What stays refused_** keeps _"a plugin or extension that talks to a running app"_; with no
     extension authorised, it binds the Figma plugin and any package a later amendment adds.
2. **A13 bound 4 — widened for migration.** A13 restated A12 bound 4 for pages as _"only the page
   entries of a YAML or JSON config, matched by page id"_. That sentence stands for the round trip.
   For a migration, `sovrium import` writes **new page entries** — never matched, never merged, a
   colliding id refused (page bound 2) — and, in the data part, the `tables[]`, `forms[]` and other
   entries and the seed files of bound 4 above. The round trip's merge (`planPageMerge`) is never
   called by a migration.
3. **Bound 8, restated for the data part only.** A13's addition to bound 8 (the synthetic seed drawn
   for an export) is untouched; the export still carries no instance row. A14 bound 8 above restates
   A12's sentence for the data part's own scope — the operator's foreign records and form responses,
   into seed files only — and the pages part keeps the sentence as written.
4. **The surface.** A13's _"no new verb"_ described its own import; `sovrium import` is A14's new
   surface, distinct from `design-system import`, which A14 leaves exactly as A12 and A13 bound it.

#### What stays refused

Every form of migration that touches an instance: an upload route, an "import from Airtable" button
in `/_admin`, a drop target or a guided import in the desktop shell's settings page, an HTTP or MCP
import tool on any transport, and a watched folder an instance polls. A sync — a fetch that runs on a
schedule, keeps a token, or writes back to the source tool — is not a migration and stays refused;
so does a fetch that runs inside an instance or on Sovrium's infrastructure on the operator's behalf.
An importer that writes a database row itself, rather than handing the seed files to
`sovrium seed`, stays refused. Foreign records in the config — a table's rows inlined as defaults,
options or static content — stay refused. An AI in the conversion — to guess a mapping, translate a
formula, or rewrite a code step — stays refused; the TODO report goes to the operator, and through
them to their own AI if they choose. An interactive importer — choose which tables to keep, preview,
adjust — is an editor and stays refused; the operator's diff tool and git history are the review
step, as A12 already holds. A2's _"no export-then-reimport round trip"_ **stands for all of them**.

#### What A14 does not touch

D1, D3 and D4 stand unamended, as do A1 through A11. D2 is **read, not amended**, as A12 and A13 read
it: its channel is the file, and every byte this command writes is a file. A12 is widened in bound 4
and restated in bound 8 for the data part, and relaxed in bound 1 for the fetch stage only; its
bounds 2, 3, 5 and 7, its refusals and its contradiction check stand, and `sovrium design-system
import` is untouched. A13 is corrected in the places listed above and nowhere else. A6's and A8's
_"no import path"_ bind the console and are untouched. Not granted and not withheld, because they
belong to the schema owners under D2 and to the implementation: the snapshot's format, the canonical
intermediate models, the report's shape, each source's mapping table, the seed-format additions
(JSONL, a source-id column for idempotent re-runs) and which sources ship in which wave. Adding a
source is a fixture and a mapping table under these bounds, not a new amendment.

#### Contradiction check

A12 bounds 1, 4 and 8 are the contradiction. Bound 4 is met by a widening that is written out and
signed, not assumed, and that keeps every prohibition the bound carried — no TypeScript edit, no row,
no draft, nothing outside the config's own folder. Bound 8 is met by a restatement scoped to the
operator's own foreign data and to seed files, with its reason kept for everything it was written
for. Bound 1 is met by splitting the command in two: the conversion keeps it word for word, and the
fetch — the one egress — is bounded on its own terms, read-only, CLI-only and holding no token. A13
is the second friction, and it is met by correction rather than reinterpretation: the places it
names Webflow are listed one by one, and the founder's signature on A14 is the signature on them.
ADR-020's ban on a visual or AI config editor is met literally: no canvas, no choice, no model, and
operator-side compute throughout. [ADR-035](./035-documentation-co-located-with-code.md) is applied,
not engaged: each user-facing flag carries its fragment in its own commit, and `sovrium library add`
is the precedent named. D2's prohibition on a runtime config-mutation transport is untouched on HTTP
and nowhere engaged, since nothing here runs inside an instance.

#### The bounded list restated — the list is the authorisation

The sixteen surfaces stand as A13 left them. `sovrium import` is a local CLI verb, not a read surface
of the console, and adds **nothing** to the list: it reads no instance, serves nothing and is reached
by no route or tool. A14, like A9, A10, A12 and A13, adds nothing to the list. **A seventeenth surface
is still not covered and takes its own amendment.**

#### The founder's rulings on the open points

The draft left six points open; each is settled, and each names the bound that carries it.

1. **Clean automations.** Every imported automation lands disabled, TODO or not (Q1). Bound 13.
2. **Personal data.** The operator's records, form responses and collaborator emails go to the
   gitignored `seed/import/`, which the importer adds to `.gitignore`; definitions still go into the
   config (Q2). Item 3 and bounds 4 and 8.
3. **Where the snapshot lands.** By default `.sovrium-imports/<tool>-<timestamp>/`, gitignored and a
   sibling of the instance's data directory, never inside it; `--out` overrides (Q3). Bound 11.
4. **A database as a source.** Read-only, the named host only, the connection URL from the
   environment like a token (the draft's reading, signed with A14). Bounds 9 and 10.
5. **The desktop shell.** A guided import stays refused and takes its own amendment (the draft's
   reading, signed with A14). Bound 14.
6. **Order with A13 on `main`.** A14 lands on `main` after A13, never before, so the correction never
   precedes the text it corrects (the draft's reading, signed with A14).

---

## Context

[ADR 021](./021-admin-dashboard-dogfooded-system-config.md) (2026-06-17) framed the Native Admin Dashboard at `/_admin` as a **config editor** — the visual modality of a runtime draft → validate → preview → publish version ledger, alongside MCP and the REST API. Its premise (ADR-021 D2) was that the dashboard **reads the live config and writes to a draft**, the same ledger MCP and `/api/admin/schema/*` write to.

A subsequent operator decision **reverses that premise**: Sovrium goes **config code-only**. All runtime config-**editing** is removed platform-wide — the dashboard's web editor, the MCP config-mutation tools, the `/api/admin/schema/*` (a.k.a. `/api/draft/*`) draft → publish backend, the version ledger, sandbox preview, drift watcher, transport-parity, and the config-change activity feed. Configuration changes **only** by editing `app.ts` / `app.yaml` files and re-deploying (git → restart).

Two reasons drive the reversal:

1. **Configuration-as-code is the brand.** Editing config as files committed to git — reviewed, diffed, versioned by the operator's own VCS — is the truest expression of the "configuration over coding" thesis (VISION.md). A runtime mutation surface duplicates what git already does, better.
2. **Pre-launch security.** A runtime config-mutation surface (a transport that can rewrite tables, pages, automations, and auth at runtime) is a large, high-value attack surface. Removing it shrinks the attack surface to the file-based boot path, which is auditable in git and validated offline by the CLI.

This does **not** retire the dashboard. The dashboard survives as a **pure operational data console**: the same auto-mounted `/_admin` surface, but read/operate-only over runtime **data** (records, automation runs, form submissions, accounts, page analytics, …), with **no** config-editing capability.

This ADR records the new decisions so they constrain all future dashboard schema, US, spec, and implementation work, and formally supersedes ADR-021's "dashboard = config editor" premise. ADR-021's body is retained as the historical record of the dogfooded-config-editor design.

---

## Decisions

### D1: The admin dashboard is a **read-only operational data console**, not a config editor

The Native Admin Dashboard is a console for viewing and operating on **runtime data**, never for mutating configuration. Its surfaces are the operational data pages — records (table data CRUD), automation executions, form submissions, users/accounts, analytics, and (Pass 2) bucket files, agent conversations, and app connections. It exposes **no** config-authoring surface: no YAML/JSON/Form/AI editor, no draft → publish, no per-object Config tab, no version ledger/history, no sandbox preview, and no config-change activity/drift/parity feed.

"Data CRUD is in scope; config mutation is out of scope" is the cut line. Creating, editing, and deleting **records** in a table is operating on data and stays. Creating, editing, or deleting the **table definition** (or any config family — pages, automations, auth, theme) is config mutation and is gone — that happens in `app.ts` / `app.yaml`.

> **Unamended, including by [A8](#a8-2026-09-22--the-config-mcp-and-the-desktop-shell-settings-page-extends-d2) (2026-09-22).** A8 authorises no dashboard surface at all. The console's refusals above survive verbatim: no editor, no draft → publish, no per-object Config tab, no version ledger/history, no sandbox preview, no drift or parity feed. What A8 authorises lives on MCP and in the desktop shell, and none of it is reachable from `/_admin`.

### D2: Configuration is **code-only** — authored as files, loaded and validated at boot, never mutated at runtime

The single configuration mechanism is the file. The operator authors `app.ts` / `app.yaml`, commits it to git, and re-deploys (restart). At boot the runtime:

- **reads** the config file (`Bun.YAML.parse` / TS config parsing),
- **validates** it against `AppSchema` (Effect Schema, the domain models in `src/domain/models/app/`), and
- **renders** the schema-driven runtime (tables / pages / automations) from the loaded config.

> **Amended in exactly one respect by [A8](#a8-2026-09-22--the-config-mcp-and-the-desktop-shell-settings-page-extends-d2) (2026-09-22) — read the amendment before applying the clause below.** The sentence removing "the MCP config-mutation tools" is **reversed for stdio only**, under eight enumerated bounds, for tools that write the **config file** the operator holds rather than a draft store the instance reads from. **On HTTP, D2 stands verbatim and complete**: no `/api/admin/schema/*`, no `/api/draft/*`, no HTTP config-mutation endpoint and no HTTP MCP write tool — which is where this decision's own Rationale locates the threat. Every other clause below is unamended. The product decision is [ADR-036](./036-desktop-app-local-development-environment.md).

The CLI provides the offline, file-based authoring aids — `sovrium schema` (emit JSON Schema for editor IntelliSense) and `sovrium validate <file>` (validate a config against AppSchema before deploy). There is **no runtime config-mutation transport**: the `/api/admin/schema/*` (and `/api/draft/*`) endpoints, the MCP config-mutation tools, and the draft / version / preview persistence are removed. The **MCP server itself is KEPT**: the operator connects an AI platform to **CRUD runtime data and run actions / MCP automations** — only its config-**mutation** tools are removed (config-editing is the paid Sovrium Cloud offering; see [ADR-020](./020-monetization-free-selfhost-paid-hosting.md)). The config-**loading** path and the schema-driven runtime are untouched — only config-**mutation** is removed.

### D3: The dashboard is still **platform-owned and auto-mounted at `/_admin`** — but it does not write config

ADR-021 D1's structural decision carries over: the dashboard ships as a platform-provided artifact, **embedded in the binary** (version-locked to the running release, per the binary-embedded-assets pattern, respecting the `isCompiled` vs `isBundled` distinction), and the runtime **auto-mounts it at `/_admin` into every running Sovrium app**. It is not part of the operator's editable config; the operator cannot edit, delete, or break it; every self-hoster gets the console for free with zero setup.

What changes from ADR-021: the dashboard no longer **writes** anything to config. The chicken-and-egg problem ADR-021 D2 spent its design budget dissolving (a bad operator edit bricking the editor) **no longer exists by construction** — the dashboard makes no config edits, so there is no edit that can brick it. The dashboard reads live config only insofar as it renders the operational data surfaces over the operator's actual tables; it never stages, validates, or publishes a config change.

### D4: Authorization collapses to a **single admin guard** — no editor/viewer tier, no editing flag

Because there is no editing surface, ADR-021 D4's editing-availability machinery is removed:

- The **F5 default-on opt-out** (`SCHEMA_EDIT_API_ENABLED`) is removed — there is nothing to opt out of.
- The **F6 dashboard-tier model** (`admin-editor` / `admin-viewer`) collapses to a **single admin guard**: an admin sees the data console; a non-admin gets **404** (anti-enumeration, standing rule S1). There is no read-only-vs-editable distinction because the whole console is operate-on-data.
- The base `/_admin` access guard (404-for-non-admin) and the `/_admin/login` carve-out are **kept** — the dashboard is still access-controlled, just not tier-split.

---

## Rationale

- **Configuration-as-code, undiluted.** D2 makes git the one source of truth and the one change mechanism — diffed, reviewed, versioned by the operator's own tooling. This is the strongest form of the VISION.md thesis, not a weaker one: the platform stops duplicating VCS with a runtime ledger.
- **Smallest attack surface.** Removing every runtime config-mutation transport (REST + MCP + the draft/version/preview persistence) eliminates a high-value attack surface. The remaining config path is the file boot path, validated offline by the CLI and auditable in git.
- **The chicken-and-egg knot vanishes instead of being managed.** ADR-021 needed D1+D2 decoupling to keep a bad edit from bricking the editor. With no editor, there is no edit and no knot — the console is trivially always-recoverable.
- **Simpler authorization.** A single admin guard (D4) is easier to reason about and to secure than a tier model plus an editing flag; no-tier roles still 404.
- **The dashboard stays a free, zero-setup operator console.** D3 preserves ADR-021's auto-mount-into-every-app benefit — every self-hoster gets the data console with their release, no central dependency — while shedding the config-editing complexity.

---

## Consequences

**Positive**

- One config mechanism (files + git), one validation path (AppSchema at boot + CLI offline). No runtime config-mutation transport to build, secure, or keep parity across.
- The runtime config-mutation attack surface is gone.
- The dashboard is a focused, read-only operational console; the always-recoverable property is structural (no edit can break it).
- Authorization simplifies to a single admin guard.
- Every self-hoster still gets a full operator data console, version-locked, zero setup.

**Negative / trade-offs**

- **Non-technical operators lose in-product config editing.** Changing a table, page, automation, or theme now requires editing a file and re-deploying — a developer-shaped workflow. This is accepted: config-as-code is the deliberate posture, and the file path is the only path. (The non-technical "edit in the browser" persona is no longer served by self-host; see the monetization consequence below.)

  > **Answered 2026-09-22, and NOT by relaxing anything above.** This consequence is the one [A8](#a8-2026-09-22--the-config-mcp-and-the-desktop-shell-settings-page-extends-d2) and [ADR-036](./036-desktop-app-local-development-environment.md) exist to address. That persona is now served **for free** by the desktop app: a local file, edited by the operator's own AI through the stdio config MCP, applied by the ordinary watcher. The workflow is still file-shaped — what changed is that the operator no longer needs a terminal to live inside it. Nothing in the clause above is weakened: there is still no in-product editor, and "edit in the browser" remains exactly as unserved as this paragraph says.

- **Config editing is not part of the self-hosted server (2026-06-22).** The whole self-hosted generator and this data console are free. Editing a config by AI is done in the desktop app, or in Sovrium Cloud, the hosted offer. See [ADR-020](./020-monetization-free-selfhost-paid-hosting.md) and the note below.
- **Removal churn.** Deleting the MCP config-mutation tools, the REST mutation endpoints, the draft/version/preview DB tables (both dialects), the editor/preview islands, and the tier-guard auth is a large code removal handled in subsequent phases; this ADR is the contract those phases delete against.

---

## Resolved: where config editing went

Removing the Admin MCP and schema-edit surface from self-hosted Sovrium **relocated** config editing
rather than deleting the capability from the product:

- The whole **self-hosted** product, the config→app generator and this auto-mounted operational **data console**, is free (ADR-020 D1).
- **Sovrium Cloud** hosts apps and offers config editing on the compute Sovrium runs (ADR-020 D3).
- The **MCP server is kept** in self-hosted Sovrium for data CRUD + actions / automations; only the config-**mutation** MCP tools were removed.

See [ADR-020](./020-monetization-free-selfhost-paid-hosting.md).

---

## Alternatives Considered

1. **Keep the config-editor dashboard (ADR-021 as-is)** — rejected. It duplicates git with a runtime ledger and carries a large config-mutation attack surface, both contrary to the config-as-code + pre-launch-security posture that drove the reversal. — **Still rejected after [A8](#a8-2026-09-22--the-config-mcp-and-the-desktop-shell-settings-page-extends-d2) (2026-09-22), and A8 is not a step toward it.** A8 authorises no dashboard surface, no ledger, no draft and no HTTP mutation endpoint; it authorises writing the operator's own config **file** from a local process. Both reasons for this rejection therefore still hold in full — there is nothing to duplicate git with, and the network-reachable attack surface is unchanged.
2. **Retire the dashboard entirely** — rejected. The operational data console is genuinely valuable (an operator needs to view records, automation runs, submissions, accounts, analytics) and the auto-mount-into-every-app delivery (ADR-021 D1 / this ADR D3) gives every self-hoster that console for free. Removing config editing does not remove the data console's value.
3. **Keep read-only config viewing in the dashboard (show config, never edit it)** — rejected for the pure-data-console scope. A config viewer (version/diff/preview surfaces) is observability of config, not of data; it pulls back the version-ledger surfaces this reversal removes. The dashboard is data-only; config is read in the operator's editor/git, not in `/_admin`. — **Superseded by [A1](#a1-2026-08-14--read-only-config-viewing-is-authorised-supersedes-alternative-3) (2026-08-14): this rejection is reversed and read-only config viewing is authorised.** The rejection text above is retained as the historical record of the original reasoning; it is no longer the contract.
4. **Keep the editor/viewer tier but make every role view-only** — rejected. With no editing surface, the editor/viewer distinction is meaningless; a single admin guard (D4) is the honest model.

---

## Review

**Review Date**: 2026-12-21 — revisit once the config-mutation removal lands GREEN and Pass 2 (bucket files, agent conversations, app connections) ships, to confirm the pure-data-console scope held and to check whether a new free-tier flagship (the flagged open question) has been decided.
