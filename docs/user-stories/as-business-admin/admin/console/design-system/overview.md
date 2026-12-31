# Design System Overview — What This App's System Is Made Of

> **Feature Area**: Native Admin Dashboard — the Overview page of the design-system console
> **Config**: `src/admin/config/pages/design-system/overview.ts` (the page), `src/domain/models/api/admin/design-system/design-system.ts` (the document its Share-and-export section hands over)
> **E2E Specs**: `specs/admin/console/design-system/overview.spec.ts`
> **Decision**: DEC-086 (the `design` key), ADR-022 amendment A2 (read-only bound)

---

## Overview

The Overview is the first page of the design-system section and the only one that describes the system rather than drawing it: a coverage list of the twelve design keys, a `Pages` list, and the `Share and export` section that hands the whole system to someone else.

The console story ([`console.md`](console.md)) keeps the claims about the SECTION: the Design group, its pages, the guard and the flat render. What one PAGE says about itself is in that page's file. So `ADMIN-DESIGN-SYSTEM-001`, `-045` and `-059` are the console's even though they are about reaching this page.

### The Share and export section

The foot of the page hands the whole system to someone else, split into an active-link half and a `From the terminal` half.

- **`-113`** — the section names both documents and states they are readable only through an active link. The list is EMPTY before a link exists (the control that stops every later clause passing vacuously). Minting shows the URL ONCE, whole and pasteable; the row that then appears identifies the link by an id tail, carries its creation date and a revoke control, and the token is not readable back off it.
- **`-114`** — the CLI block is a markup-only copy scope with no island, and there is deliberately NO server-rendered share-link copy scope. The URL is handed over inside the mint island, because minting is a WRITE and `-054` places that write there.
- **`-115`** — HTTP and the CLI are offered (the positive control), and no MCP resource URI is offered anywhere on the page.

`system.design_system_shares` stores a **SHA-256 digest** of the token and has no plaintext column. The URL is returned exactly once — in the `201` of `POST /api/admin/design-system/shares` — and no later request can render it. `ADMIN-DESIGN-SYSTEM-030` asserts that no re-listing carries the token, its digest, or any `token`/`hash`-shaped key, and `-117` pins the list row's key set to exactly `id` and `createdAt`.

`ADMIN-DESIGN-SYSTEM-054` is in [`console.md`](console.md): it asserts the hand-over has exactly ONE home in the section, which is a claim about the section's structure rather than about one page.

**Specs**: `specs/admin/console/design-system/overview.spec.ts`

---

## US-ADMIN-CONSOLE-DESIGN-SYSTEM-OVERVIEW: The Overview States What the System Is Made Of, and What Is Mine

**As a** Sovrium operator,
**I want to** open one page that tells me what my design system contains, which parts of it I actually declared, and hands me the export path in the form I will paste it in,
**so that** I can judge my own configuration at a glance instead of counting tokens in a JSON document.

### Previews from the app's own values

`-290`, `-291` and `-292` make each row's preview a drawing of the app's own values. Each preview is addressed by `[data-design-overview-preview="<slug>"]` inside its row; a Foundations swatch names its token in `data-design-preview-swatch`; a Voice preview with nothing to quote carries `data-design-preview-state="undeclared"`.

An app declaring no template has no Components row at all (`ADMIN-DESIGN-SYSTEM-276`), and one declaring no `design.voice` has no Voice row, so `-292`'s not-declared arm is a voice that declares neither a `prefer` nor a `personality` line.

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                        | Status |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DESIGN-SYSTEM-047                 | The Overview lists the section pages this app has as rows that each say what the page holds, never a row for the retired UI kit, and carries no at-a-glance census                                                               | ✅     |
| ADMIN-DESIGN-SYSTEM-075                 | The Overview says which keys this app DECLARED, which it INHERITED and which are NOT DECLARED, and names the key for each gap as a link to its article in the published manual on sovrium.com, never to a path under the console | ✅     |
| ADMIN-DESIGN-SYSTEM-078                 | Each Share-and-export payload copies in the form it is pasted in                                                                                                                                                                 | ✅     |
| ADMIN-DESIGN-SYSTEM-113                 | The share section names what a link hands over, and lists each active link with its date and a revoke control                                                                                                                    | ✅     |
| ADMIN-DESIGN-SYSTEM-114                 | The CLI block is copyable text with no island, and the share URL is handed over only where it is minted                                                                                                                          | ✅     |
| ADMIN-DESIGN-SYSTEM-115                 | HTTP and the CLI are offered as the paths, and no MCP resource is implied anywhere                                                                                                                                               | ✅     |
| ADMIN-DESIGN-SYSTEM-273                 | The retired UI kit and its per-type pages answer 404 to an admin, and neither the Overview nor the sidebar offers a UI kit row                                                                                                   | ✅     |
| ADMIN-DESIGN-SYSTEM-274                 | The Overview points once at `sovrium docs components`, where the engine's component catalogue is documented, and no other section page points at it at all                                                                       | ✅     |
| ADMIN-DESIGN-SYSTEM-281                 | The Brand row previews the serving app's own mark (its logo, else the monogram of its display name) beside its name, and never Sovrium's                                                                                         | ✅     |
| ADMIN-DESIGN-SYSTEM-290                 | The Foundations row previews filled swatches of the app's own colours, the declared ones first in declaration order, never empty boxes                                                                                           | ✅     |
| ADMIN-DESIGN-SYSTEM-291                 | The Components row previews the app's first declared template, by drawing or naming it, never a crumb from the console's own vocabulary                                                                                          | ✅     |
| ADMIN-DESIGN-SYSTEM-292                 | The Voice row previews the app's first preferred line, else its first personality trait, else a not-declared state, never a stock sentence                                                                                       | ✅     |
| ADMIN-DESIGN-SYSTEM-OVERVIEW-REGRESSION | An operator reads the Overview, sees what is theirs, and hands the system over from its foot                                                                                                                                     | ✅     |

### The rows are the pages this app has

The Overview lists the section pages THIS app has: Foundations always, Components, Brand and Voice only where the app declares their subject. It carries the one pointer a reader needs to the engine's catalogue: `sovrium docs components` (`-274`), named once, here, because the console's subject is the operator's app and not the engine.

Each row holds the page's name, one line about the page, a preview of what it holds and a chevron, the whole row being the link (`-047`). Bare nouns tell a reader nothing about which page answers their question, so the line is asserted to be there and to be longer than the page's own name. The count is asserted too: an extra row is invisible to a loop over known slugs.

### The Overview mirrors the operator's app, and its gap links leave the console

- **Each NOT DECLARED row names its key as a link to the article that explains it**, at the published manual's address on sovrium.com, never a relative path the mount would prefix (`-075`). `-264` holds the same pattern for the Brand and Voice cards.
- **The Brand row's preview is the serving app's mark** (`-281`): the same engine-filled `data-app-mark` tile the sidebar head and the login card draw — the app's `design.logo`, else the monogram of its display name — beside the app's own name, and no `Sovrium` anywhere on the row.

### The coverage list answers "how much of this is mine"

An author opens this page to ask "how much of this is mine", and a row of counts answers "how much of it is there". So the page carries no at-a-glance census (`-047`), and the figures are pinned against the document by `API-ADMIN-DESIGN-SYSTEM-013`.

`-075` asserts the state per row rather than the glyph, in `data-design-coverage-state`, whose vocabulary is CLOSED at `declared` / `inherited` / `not-declared`. A key the platform SUPPLIES is answered, working, and needs nothing from the author; a key nobody supplies is a gap. The spec holds the section's tally against the rows under it. Two clauses make the criterion non-vacuous:

1. **A three-sided fixture.** `buildConsoleApp` declares principles, writing rules and one colour role; inherits its type scale and spacing; and declares no logo — so a build that answered one word everywhere fails whichever word it picked.
2. **An undeclared row names its key, as a LINK.** ADR-022 keeps this console read-only and `-003` sweeps the page for verb-named buttons, so the affordance is navigation to the key's documentation. There are two controls in the other direction: a DECLARED row offers no link, and neither does an INHERITED one.

### What each payload copies (`-078`)

The affordance is MARKUP — a `[data-code-copy-scope]` ancestor, a `[data-copy-code]` button and a `[data-copy-target]` payload, driven by the delegated `copyCodeScript` every page carries.

A copy button hands over the thing that works when pasted, not the thing that reads well on screen. The command copies the whole runnable string INCLUDING the config file it reads: `sovrium design-system app.ts`. The export chip copies the **path only** — it renders as `GET /api/admin/design-system.md` because a reader needs the verb, but `GET ` pasted into a browser bar, a `fetch` call or an agent brief is broken in all three. The export chip is an `<a>`: it is somewhere a reader can go.

The section is located in the spec by its HEADING as well as by a testid.

### Implementation References

- **Page**: `src/admin/config/pages/design-system/overview.ts`
- **Copy buttons**: `copyCodeScript`, rendered by `src/presentation/render/registry/code-block-component.tsx` and `src/presentation/render/registry/design-components.tsx`
- **E2E Spec**: `specs/admin/console/design-system/overview.spec.ts`

### Not specified here

- **The sidebar row that reaches this page** — `-001`, `-045` and `-059` in [`console.md`](console.md). Arriving here is a claim about the section; what the page then says is this file's.
- **The read-only bound and the confidentiality sweep** — `-003` and `-007` in [`console.md`](console.md) sweep every console page, this one included, and are stated once for the section rather than per page.
- **What the exports CONTAIN** — `API-ADMIN-DESIGN-SYSTEM-*` in [`export.md`](../../design-system/export.md). `-047` asserts the Overview AGREES with the document; whether the document is right is pinned where it is served.
