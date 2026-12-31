# Design System Brand — The Identity an App Declared

> **Feature Area**: Native Admin Dashboard — the Brand page of the design-system console
> **Config**: `src/admin/config/pages/design-system/brand.ts` (the panel), `src/domain/models/app/design/logo.ts` (the mark), `src/domain/models/app/design/imagery.ts` and the `colorRoles` / `zones` keys of `src/domain/models/app/design/index.ts`
> **E2E Specs**: `specs/admin/console/design-system/brand.spec.ts`
> **Decision**: DEC-086 (the `design` key), ADR-022 amendment A2, ADR-024 (the semantic palette)

---

## Overview

The Brand page answers a different question from Foundations. Foundations shows what a colour **is**; Brand shows what it is **for** — which mark may be drawn, at what size, with how much space around it; which colour carries the one call to action; what a picture on this app may be; and which zone each route family falls into.

**Specs**: `specs/admin/console/design-system/brand.spec.ts`

---

## US-ADMIN-CONSOLE-DESIGN-SYSTEM-BRAND: The Brand Page Shows the Identity This App Declared

**As a** Sovrium operator,
**I want to** see the mark, the colour roles, the imagery rules and the zones my app actually declared — and, where I have declared nothing, what declaring would produce,
**so that** I can hand someone the identity of this app without writing it out again, and can tell a gap from an unsupported feature.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                       | Status |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DESIGN-SYSTEM-041              | An app declaring `design.imagery` and nothing else sees its imagery rules and an honest "no logo declared", not a claim that it declared nothing                                                | ✅     |
| ADMIN-DESIGN-SYSTEM-051              | A declared mark renders in both variants with its clear-space rule verbatim, its `minWidth`, its misuse list, its colour roles and its zone map                                                 | ✅     |
| ADMIN-DESIGN-SYSTEM-083              | An app that declares none is shown what a declared mark publishes, as a worked example: the clear-space lockup, a do/don't pair, and a route to the public placement rules                      | ✅     |
| ADMIN-DESIGN-SYSTEM-084              | An app declaring no colour roles is told the key is not configured and linked to its article, not shown one drawn for it                                                                        | ✅     |
| ADMIN-DESIGN-SYSTEM-085              | The imagery rules are set against what they refuse, with one visual example of each                                                                                                             | ✅     |
| ADMIN-DESIGN-SYSTEM-086              | Each zone is listed by pattern and name with no accent budget, and the voice half is reachable rather than merely mentioned                                                                     | ✅     |
| ADMIN-DESIGN-SYSTEM-263              | A misuse tile is painted in the error tokens rather than in the page's own ink                                                                                                                  | ✅     |
| ADMIN-DESIGN-SYSTEM-264              | Every Not configured card on the Brand and Voice pages links to the published manual on sovrium.com, never to a path the console mount answers with 404                                         | ✅     |
| ADMIN-DESIGN-SYSTEM-277              | An app whose `design` declares tokens and nothing of its identity (no logo, colour roles, imagery, principles or zones) has no Brand page: it answers 404 and the Overview offers no row for it | ✅     |
| ADMIN-DESIGN-SYSTEM-BRAND-REGRESSION | An operator reads the brand identity, and an imagery-only app is not told it declared nothing                                                                                                   | ✅     |

### This page is the only host

The brand content has one address, `/_admin/design-system/brand`, and one scheme axis for chrome and specimen together. On a console page `:root` carries Sovrium's chrome theme and the operator's tokens are re-emitted under `[data-design-app-scope]`, so every assertion here is a content assertion scoped by `data-testid` to a subtree rendered inside that scope.

`-092`'s sweep covers **both** guidance pages — Brand and Voice. It is specified in [`voice.md`](voice.md), with an explicit two-page floor: a sweep over one guidance page out of two would let the other ship unswept.

### The absent case is the common case, and it is the one that has to read well

Many apps declare no `design.logo` and no `design.colorRoles`. So the state an operator often meets on this page is the EMPTY one, and a page that renders a blank region there reads as a rendering failure rather than as an honest answer.

`-041` names the key that would fill the region, rather than leaving it blank or claiming the app declared nothing. `-084` does the same for the colour roles and links to the article that explains the key. A region never fills itself with a specimen: the page's whole claim is that everything on it was read from the operator's config, and the sweep of `ADMIN-DESIGN-SYSTEM-092` holds that for both guidance pages.

### `-086` is deliberately narrow

`zonesBlock` renders each zone's pattern and name, and a LINK to the Voice page. A cross-reference a reader has to navigate by hand is a footnote, and this console is a set of pages whose job is leading an operator between them.

### `-263` asserts PAINT

`-083` and `-085` each pin that a do/don't pair exists and that the two tiles carry opposed verdicts. Neither says anything about how the `dont` half **reads**, and that is the half a reader must not skim past: a misuse rule set in the same ink as the prose around it is a sentence, not a refusal.

The class names prove nothing either: Tailwind v4 mints a `text-X` / `border-X` utility **only where a `--color-X` custom property is registered**. The palette registers `--color-error-bg`, `--color-error-border`, `--color-error-fg`, `--color-error-solid` and the numbered ramp — and no bare `--color-error`, which the default theme layer reads as the author override slot for `--sv-error-solid`. So the tiles ask for the two role tokens, and a class with no rule behind it would inherit the page's ink.

Three things the criterion does that a naive version would not:

- **It rasterises.** Computed colours on this console do not serialise consistently — a theme token comes back as `rgb(...)` and an inherited page colour as `oklch(...)`, because the two are authored in different spaces. A string compare between them is meaningless in both directions. Each colour is painted into a 1x1 canvas and the pixel read back.
- **It resolves the tokens rather than hardcoding them.** A literal `rgb(161, 43, 26)` would pin a palette VALUE, which is a design decision free to move, and the next legitimate palette change would turn this red for a reason unrelated to what it asserts. The probe reads each token through a throwaway element appended **inside the tile**, so every value is resolved in exactly the cascade the tile is painted in — which matters on a console page, where `:root` carries Sovrium's chrome theme and the operator's tokens are re-emitted under `[data-design-app-scope]`.
- **It asserts the border is neither the neutral border NOR the page ink**, which is what the `currentColor` fallback paints. A vacuity guard runs first in both cases: if the palette ever made two of these four tokens the same colour, the criterion fails loudly instead of passing on a page it can no longer distinguish.

### The Brand page exists only where the app declares an identity

Brand reads the identity half of `design` — the logo, colour roles, imagery, principles and the zone map. An app whose `design` sets only tokens (colours, type, radius) has a theme and no brand, and its Brand page answers 404 like an unknown path rather than a page of "Not configured" cards about an identity it never claimed (`-277`). Tokens are Foundations' subject, and Foundations exists on every app.

### Implementation References

- **Source**: `src/admin/config/pages/design-system/brand.ts`
- **Fixtures are duplicated, not imported.** `buildImageryOnlyApp` and `IMAGERY` also exist in `voice.spec.ts`, which needs them for `-092`'s cross-page sweep. A shared fixture imported between spec files couples two suites to one shape; a duplicated one is honest about being two inputs that happen to agree today.
- The populated case uses the `buildBrandedApp` fixture; `-041` covers the absent case.
- **Clear space is PROSE and must stay prose on screen.** `design.logo.clearSpace` is a `Schema.String`: a charter expresses clear space RELATIVE to the mark, so a single number would force an author to publish one placement's answer as the rule. `-051` asserts the declared sentence appears verbatim and never a computed offset; `minWidth` goes the other way and IS a dimension, so it is printed as its value.
- **The rail**: Brand carries an On-this-page rail (`ADMIN-DESIGN-SYSTEM-087`, in `console.md`) whose four entries are this page's sections. Its dead-link control also pins the `railEntriesFor` arm, because membership in `RAILED_PREVIEW_SECTIONS` without an arm ships an empty entry list beside a page still sized to carry an index — room bought for a rail that never renders.
