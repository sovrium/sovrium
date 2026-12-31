# Design System Console

> **Feature Area**: Native Admin Dashboard — the app's design system, rendered
> **Schema**: `src/domain/models/app/admin/admin-data-nav.ts` (nav), `src/admin/config/pages/design-system/` (the console pages), `src/domain/models/app/design/` (the source key)
> **E2E Specs**: `specs/admin/console/design-system/console.spec.ts`
> **Decision**: DEC-086 (the `design` key), ADR-022 amendment A2

---

## Overview

`sovrium design-system` hands the design system to an agent. This hands it to a human — the operator, looking at their own running instance: a navigable **section** at `/_admin/design-system[/:page]`, in the console's chrome, composed from config component-types.

| Route                               | Page            | What it carries                                                                         | Where it exists                            |
| ----------------------------------- | --------------- | --------------------------------------------------------------------------------------- | ------------------------------------------ |
| `/_admin/design-system`             | **Overview**    | What the app declares, the way into each page, the exports and the share link           | Always                                     |
| `/_admin/design-system/foundations` | **Foundations** | Every token at the value it resolves to; the type ladder; computed contrast ratios      | Always                                     |
| `/_admin/design-system/components`  | **Components**  | The app's OWN `components[]`, each on a page of its own, with usage counts and guidance | Where the app declares a template (`-276`) |
| `/_admin/design-system/brand`       | **Brand**       | `design.logo`, imagery rules, colour roles, the zone map                                | Where the app declares an identity         |
| `/_admin/design-system/voice`       | **Voice**       | Principles, voice, tone by moment, per-zone voice overrides                             | Where the app declares a voice             |

The pages are the rows of the sidebar's **Design** group (`-001`, `-045`, `-059`). `/_admin/design-system/ui-kit` and `/_admin/design-system/preview/...` are not addresses: `-004` asserts each answers 404 **for an admin**, which is the only caller for whom "this route does not exist" is distinguishable from "you may not have this". The engine's own component catalogue is shadcn's and is documented by `sovrium docs components`.

### One document, in the operator's design

The specimens are drawn in the page itself, with no frame between the chrome and them: **the preview IS the real renderer** — real CSS, real islands, real page pipeline. The one exception is a component's own page, whose width frames are documents of their own (`-240` … `-245`).

The operator's `theme`, `typeScale`, `density`, `components`, `ramps`, `scales` and `colorRoles` replace the reference design key by key in the console's stylesheet, while `zones`, `logo`, `voice` and `imagery` stay the reference's (DEC-126). So the declared design reaches the chrome and the specimens alike (`-002`, `-058`), and the reference supplies only the keys the operator declared nothing for.

The subtree marked `[data-design-app-scope]` carries the operator's `components[]` into the CSS candidate corpus and anchors the specimens.

**`-058` reads paint, never `--sv-*`.** `default-theme-layer.ts` declares `--color-<role>: var(--sv-<role>)` once at `:root`, so the alias resolves there and inherits into any wrapper as a **literal**, and every Tailwind utility reads the alias. A wrapper re-declaring only `--sv-*` would read back perfectly on every token probe and paint every utility with the reference's colours. The oracle is therefore a **painted** element, and the fixture's garish colours are the anti-vacuity device: a theming assertion needs a value that cannot be reached by inheriting.

### One scheme axis

The scheme is one axis for chrome and specimens together, and the operator sets it with the Light, Dark and System choices of the account menu (`ADMIN-DESIGN-SYSTEM-073`, in [`foundations.md`](foundations.md)). `localStorage.theme` and `html.dark` carry it, through the platform's shared head script, so a stored theme paints both halves before first paint. The section declares no scheme control of its own.

- **`?scheme=dark|light` is a deep link.** It sets the axis for one request, chrome and specimens together, and persists nothing (`-006`): a link an operator was _sent_ has to show them what the sender saw. `-056` asserts that the stored key is unchanged after such a visit, in both directions.
- **A stored preference wins when nothing is asked for** (`-056`, `-118`). A declared `design.colorScheme` describes the operator's app; it is not an instruction about how the console paints.
- **The mixed state is unreachable** (`-062`): a dark deep link darkens the chrome with the specimens, and a light one arriving at a console stored in dark lightens both.
- **The setup matters.** Playwright opens each context with an empty `localStorage`, so `-118`'s setup _is_ the spec: a stored theme, and no `?scheme=` anywhere.
- **The oracle is the repaint**: the `dark` class on `<html>`, plus a measured `background-color` on the scope AND on the chrome. A printed token value, or `scheme=dark` in an `href`, is satisfied by a document that rendered light while describing itself as dark.
- **The fixture declares `darkColors`** wherever a repaint is asserted. An app declaring no dark palette paints one value in both schemes, and is not dragged into Sovrium's dark.

### The read-only invariant

ADR-022 A2 authorises this surface only while it has no edit affordance and no write endpoint. `ADMIN-DESIGN-SYSTEM-003` holds that in five parts:

1. The zero-textbox and zero-combobox counts are taken on the **chrome**, outside `[data-design-app-scope]`, which is where a config editor would arrive. Inside the scope, controls are expected: a specimen input is drawn by the real renderer.
2. Zero `<form>`, **page-wide**.
3. Zero button named by a write verb (`/save|set|apply|edit|update|reset|publish/i`), **page-wide**.
4. **Every control inside the scope is inert**: no `form` ancestor, no `form=` attribute pointing at one elsewhere in the document, no `formaction`, no `type="submit"`. "Inert" means _submits nowhere_, not _does nothing_.
5. **A specimen that hydrates an island is LIVE, and its interactivity ends in the reader's own browser** (DEC-150). It may change view state; it may not write.

The bound for part 5 is a single question:

> **Does anything survive the reader closing the tab?** Nothing may.

Permitted, because it lives in the reader's browser and nowhere else: which tab is selected, which disclosure is open, which column is sorted, where a divider sits, what has been typed into a specimen field. Forbidden: a form submission, a persisted mutation, any non-GET request, any `/api/` call that is not a read.

**The guard is `expectWritePathBound`.** Every criterion that interacts with a specimen attaches `recordRequests` first and asserts after: no `form[action]`, no `form[method]`, no submit control, no forbidden-verb button, no non-GET request, no cross-origin request.

**An affordance that is drawn is an affordance that answers.** A specimen may not invite an interaction it does not honour.

**The scheme choice is not an edit affordance.** It changes how the reader's own browser renders the page and writes one key to their own `localStorage`; it touches no app config and reaches no server.

**Substituting styled `<div>`s for real controls is not an option.** The console's contract is that components are drawn by the renderer the operator's own pages use, under their own theme.

**The verb match stays a substring, deliberately.** `set` is a substring of `Settings` and `Asset`, so false positives happen. Anchoring to whole words would also stop matching `Autosave` and `Republish`. A false positive fails loudly and is fixed by renaming a specimen; a false negative is silent.

### Three traps for a spec on this surface

1. **Never assert the console's `body` background.** The console puts no background utility on `body`, so it reads `rgba(0, 0, 0, 0)` and the assertion is vacuously true. The honest channels are the resolved role token, the inherited text colour, and a genuinely painted element (`specs/admin/_theme-probes.ts`).
2. **Every isolation assertion needs a positive control**: a 404 assertion passes trivially while the route does not exist, so an admin's 200 comes first.
3. **An absence asserted on a page that 404s passes.** Every page's assertions open by proving the page RENDERED before claiming anything is missing from it.

### The positive control reads the page's own name, not the section's

1. **The `h1` is that page's OWN name** — exact, not a regex, so a Brand route rendering the Voice body fails.
2. **The breadcrumb places it under the section** — `aria-current="page"` marks this page's crumb, and the trail ahead of it names `Design system`.

Whether the section name is ALSO restated above the `h1` is a presentation choice these criteria do not force.

### The Foundations rail is asserted as a mirror, not as a list

**Which** sections Foundations heads, how many, and in what order is `ADMIN-DESIGN-SYSTEM-072`'s subject ([`foundations.md`](foundations.md)). `-074` owns something narrower: that the page carries a rail at all, that the rail indexes **that page**, and that following an entry lands on an id that exists inside the operator's own scope.

So its expected titles are **derived** — read off the level-2 headings inside the preview surface, and compared to the rail's entries as an ordered equality. A region added, renamed or reordered needs no edit in `console.spec.ts`. Two floors guard it against passing on a page that rendered nothing. An entry list decays into anchors pointing at ids that no longer exist, and a decayed rail looks identical to a working one until it is followed.

### No PNG baseline, deliberately

- **Its content IS the design.** Every legitimate token change rewrites the page, so a baseline would need regenerating on exactly the commits where a reviewer is least able to tell an intended change from a regression.
- **The captured pixels would be the FIXTURE's theme, not Sovrium's.**
- **A baseline nobody dares regenerate is worse than none.**

Structure is asserted through roles and counts, appearance through computed style — the instrument that distinguishes whose theme is painting what.

---

## US-ADMIN-CONSOLE-DESIGN-SYSTEM-CONSOLE: The Design System, Rendered

**As a** Sovrium operator,
**I want to** navigate my app's design system as a section — its tokens, its brand, its voice, its components and every prebuilt component under my own theme — and hand the whole thing to an agent from one page,
**so that** I can see what my configuration actually produces, including everything it inherited and never declared, and point someone (or something) at the part of it that matters.

### A component page is reached, and left, through a column (`-082`)

Without a way across, the Components tree is reachable only downwards. The navigation column answers that: it is bound to the same `components[]` rows the cards read, its entries are **routes** rather than anchors, and it is carried by the index and by each component page alike. The component being read is marked exactly once, and the column's own root is the way back up. The column belongs to the section; the frameless Overview has none.

### Three pages exist only where the app declares their subject

A reader is never shown a page about nothing: **Components** needs a reusable template (`-276`), **Brand** the identity half of `design` ([`brand.md`](brand.md)), **Voice** a voice ([`voice.md`](voice.md)). `-005` holds the bare app on that footing. The Components gallery groups the app's templates by kind (`-275`) and offers each one's `$ref` to copy (`-080`).

### Samples, props and scale

- **A specimen draws on sample data** (`-282`): a variable's sample is the value the FIRST page in `pages[]` declaration order supplies through `{ component, vars }`; a variable no page supplies prints its own name without the `$`. That holds on the index's inline specimen and inside each of the three width frames, which are documents of their own and are asserted separately.
- **The page names the props** (`-283`): a table (Prop, Type, Sample), one row per variable, in the order the template reads them; Type is the component type of the node the variable fills (`text`, `button`). The usage read carries the rows as `propRows`, optional.
- **Each frame is scaled to its column** (`-284`) and its heading states "shown at N %". Scaling is visual only: the framed document still lays out at 1280, 768 and 375. `-243` is a ratio (height shown over width shown), so it holds at any scale.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                                                                                                                                                                             | Status |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DESIGN-SYSTEM-001          | The design-system pages are the rows of the sidebar's Design group, and the section's front page is one gesture away once the group is open: the group's first row, named Design system, is a link to it. No `Design system` disclosure sits between the group label and its pages, and no row for the section appears in the Developers group                        | ✅     |
| ADMIN-DESIGN-SYSTEM-045          | The Design group folds behind its label, a button carrying `aria-expanded`: shut on a page outside the section, it shows its five pages when the label is pressed (Design system, Foundations, Components, Brand, Voice on an app declaring all three subjects), each a link to its own page, marks the one being read, and arrives open on every page of the section | ✅     |
| ADMIN-DESIGN-SYSTEM-059          | The five design-system pages read as the Design group's own rows (all of them in that one group, none nested under another row), and the page being read is marked by a surface its siblings do not carry                                                                                                                                                             | ✅     |
| ADMIN-DESIGN-SYSTEM-058          | Every section page draws its specimens with the operator's declared design, in both schemes, with no reference value standing in for a token they set                                                                                                                                                                                                                 | ✅     |
| ADMIN-DESIGN-SYSTEM-002          | The operator's declared design reaches every console page, and the reference supplies only the keys they declared nothing for                                                                                                                                                                                                                                         | ✅     |
| ADMIN-DESIGN-SYSTEM-003          | No edit affordance on any console page: zero forms and zero write-verb buttons page-wide, zero text fields or comboboxes in the chrome, every specimen control inert (A2), with the Components page's drawn template and the account menu's Light, Dark and System choices (chrome, outside the app scope) as the controls that keep the sweep falsifiable            | ✅     |
| ADMIN-DESIGN-SYSTEM-004          | An admin gets 200; anonymous and member callers get 404 on every console page and every component page; the retired preview routes, the retired UI kit and its per-type pages answer 404 to an admin too                                                                                                                                                              | ✅     |
| ADMIN-DESIGN-SYSTEM-005          | An app declaring no design at all still renders a complete section from the inherited v1 layer (its Overview and Foundations), and the pages it has no subject for (Components, Brand, Voice) are neither listed nor served                                                                                                                                           | ✅     |
| ADMIN-DESIGN-SYSTEM-006          | `?scheme=dark` moves the whole section to dark, chrome included, and persists nothing                                                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-DESIGN-SYSTEM-062          | The chrome and the specimen repaint together, so the section never renders half dark, in both directions                                                                                                                                                                                                                                                              | ✅     |
| ADMIN-DESIGN-SYSTEM-056          | `?scheme` wins for its request; a stored theme wins when no scheme is asked for, on the one axis                                                                                                                                                                                                                                                                      | ✅     |
| ADMIN-DESIGN-SYSTEM-007          | No table data and no env value reaches any console page, the Components one included                                                                                                                                                                                                                                                                                  | ✅     |
| ADMIN-DESIGN-SYSTEM-008          | The system draws flat on every section page and nothing is embedded anywhere; the retired `/preview/` namespace leaves the disambiguation with no subject                                                                                                                                                                                                             | ✅     |
| ADMIN-DESIGN-SYSTEM-009          | The voice section renders the declared principles, voice rules and tone by moment                                                                                                                                                                                                                                                                                     | ✅     |
| ADMIN-DESIGN-SYSTEM-046          | An On-this-page rail scrolls the framed section into view and reflects which one is being read                                                                                                                                                                                                                                                                        | ✅     |
| ADMIN-DESIGN-SYSTEM-050          | Each declared reusable component is rendered on its own, beside its usage guidance and usage count                                                                                                                                                                                                                                                                    | ✅     |
| ADMIN-DESIGN-SYSTEM-064          | A component's translation keys resolve on the Components page, while the operator's locale table never repaints the console's own chrome                                                                                                                                                                                                                              | ✅     |
| ADMIN-DESIGN-SYSTEM-054          | The Overview hands an agent the whole system (both exports, the CLI command, the share-link island), and the section offers it in exactly one place                                                                                                                                                                                                                   | ✅     |
| ADMIN-DESIGN-SYSTEM-055          | A reader scrolls one region through a whole section                                                                                                                                                                                                                                                                                                                   | ✅     |
| ADMIN-DESIGN-SYSTEM-074          | Foundations carries an On-this-page rail whose entries are that page's own sections, each anchoring a real id                                                                                                                                                                                                                                                         | ✅     |
| ADMIN-DESIGN-SYSTEM-079          | A component specimen is constrained to a chosen width, and the page says a width is all it constrains                                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-DESIGN-SYSTEM-080          | A component names the routes it is embedded on, and copies the `$ref` that places it: `$ref: <name>`, not its own config                                                                                                                                                                                                                                              | ✅     |
| ADMIN-DESIGN-SYSTEM-081          | A heavy component shows collapsed on the index, and a bookmarkable link draws it in full                                                                                                                                                                                                                                                                              | ✅     |
| ADMIN-DESIGN-SYSTEM-082          | A column navigates between the components this app declares, carried by the Components index and by every component page alike, and the frameless Overview carries none                                                                                                                                                                                               | ✅     |
| ADMIN-DESIGN-SYSTEM-133          | Every way into a component page that the Components index offers actually opens, and a name this app does not declare is refused                                                                                                                                                                                                                                      | ✅     |
| ADMIN-DESIGN-SYSTEM-087          | Brand carries an On-this-page rail whose four entries anchor real sections                                                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-DESIGN-SYSTEM-145          | A standalone console link drops the hover underline and still answers the hover with colour                                                                                                                                                                                                                                                                           | ✅     |
| ADMIN-DESIGN-SYSTEM-REGRESSION   | An admin reads the declared voice rules and moves the whole section to dark with one control                                                                                                                                                                                                                                                                          | ✅     |
| ADMIN-DESIGN-SYSTEM-REGRESSION-2 | An admin walks the section from the sidebar and hands the whole thing to an agent                                                                                                                                                                                                                                                                                     | 🔴     |
| ADMIN-DESIGN-SYSTEM-REGRESSION-3 | A scheme deep link wins for one request, and an operator's stored scheme wins the rest of the time                                                                                                                                                                                                                                                                    | ⏳     |
| ADMIN-DESIGN-SYSTEM-REGRESSION-4 | An admin runs a pointer down four console pages and no link answers with an underline                                                                                                                                                                                                                                                                                 | 🔴     |
| ADMIN-DESIGN-SYSTEM-116          | Every railed page section is visible to the scroll-spy, not only addressable by the rail                                                                                                                                                                                                                                                                              | ✅     |
| ADMIN-DESIGN-SYSTEM-118          | The Components gallery renders entirely in the stored scheme, tiles and specimens included, with no query at all                                                                                                                                                                                                                                                      | ✅     |
| ADMIN-DESIGN-SYSTEM-275          | The Components gallery groups the app's templates under the kind each one's root type makes it (Page sections, Cards, Forms, Navigation, Data views), draws no heading for a kind it has no template of, and each tile names its template, how many pages use it, and offers Copy `$ref`                                                                              | ✅     |
| ADMIN-DESIGN-SYSTEM-276          | An app declaring no reusable template has no Components page: the index and every component page answer 404, and neither the Overview nor the sidebar offers the row                                                                                                                                                                                                  | ✅     |
| ADMIN-DESIGN-SYSTEM-240          | Each viewport frame on a component page re-renders the subject in a document of its own, laid out at the width it is headed with                                                                                                                                                                                                                                      | ✅     |
| ADMIN-DESIGN-SYSTEM-241          | The subject's own breakpoint fires, so the narrow frames draw the layout the wide one does not                                                                                                                                                                                                                                                                        | ✅     |
| ADMIN-DESIGN-SYSTEM-242          | Every framed document renders in the console's own scheme, whether that scheme was deep-linked or stored                                                                                                                                                                                                                                                              | ✅     |
| ADMIN-DESIGN-SYSTEM-243          | Each frame is sized to its content, and the three share one left edge                                                                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-DESIGN-SYSTEM-244          | The framed document is served to the operator who may read the page, a name the app does not declare is refused, and no other origin may embed it                                                                                                                                                                                                                     | ✅     |
| ADMIN-DESIGN-SYSTEM-245          | An anonymous caller is refused the framed document with 404, the answer the page itself gives                                                                                                                                                                                                                                                                         | ✅     |
| ADMIN-DESIGN-SYSTEM-279          | A template whose choice control reads its options from a table still draws in every width frame, served 200 and frameable by this origin only, and the control offers none of that table's options                                                                                                                                                                    | ✅     |
| ADMIN-DESIGN-SYSTEM-282          | Every specimen draws on sample data (the value the first page in declaration order gives each variable, or the variable's own name when no page gives one), so no `$` variable reaches the index or any of the three width frames                                                                                                                                     | ✅     |
| ADMIN-DESIGN-SYSTEM-283          | A component page lists its template's props in a table (prop, type, sample), one row per variable, in the order the template reads them; a click on the Prop header sorts the rows by prop name                                                                                                                                                                       | ✅     |
| ADMIN-DESIGN-SYSTEM-284          | Each width frame is scaled to fit its column and states the scale it is shown at; none is wider than the column, none scrolls sideways, and each shows its whole height while still laying out at its stated width                                                                                                                                                    | ✅     |
| ADMIN-DESIGN-SYSTEM-305          | A component's own page, opened by its address, arrives with the sidebar's Design group open and the Components row current, the only current row; the section's front page, whose address every sibling starts with, is current on that page alone                                                                                                                    | ✅     |
| ADMIN-DESIGN-SYSTEM-306          | Every design-system tab is titled with the host app's display name and then the page (« Design system », « Foundations », « Components »), and a component's own page with the component's name, in the server's response as in the live tab                                                                                                                          | ✅     |
| ADMIN-DESIGN-SYSTEM-314          | Every design-system page draws its title at the size and weight every other console page draws its title at, so the console has one title size                                                                                                                                                                                                                        | ✅     |
| ADMIN-DESIGN-SYSTEM-REGRESSION-5 | An admin reads one component at three widths and sees three real layouts, in the scheme they are already reading in                                                                                                                                                                                                                                                   | 🔴     |

### The console's language is its own (`-064`)

The console draws its chrome from **its own** translation table, in the language the operator chose for the console (`ADMIN-DASHBOARD-DATA-NAV-028`). `-064` sweeps for a word of the fixture OPERATOR's table, which the console never draws in any language, so the sweep fails exactly when the operator's `languages` block leaks into the console's chrome. The same isolation for a persisted **preference** is `APP-LANGUAGES-057`: a preference is clamped to the `languages.supported` of the surface being rendered.

Two details of its assertion:

- **The residue is a BARE key, not a `$t:` one.** The renderer strips the sentinel and prints `nav.manifesto`, so an assertion written against `$t:` alone cannot fail there.
- **A body-wide absence sweep and a copy payload cannot coexist.** A copy payload has to be readable text in the DOM to be copyable, so an absence sweep is scoped to the surface whose defect it describes: here `[data-design-viewport-frame]`, which holds only rendered specimen content. The copy payload is not resolved text: an author pasting resolved strings would silently lose the i18n binding.

### A viewport frame is a document of its own (`-240` … `-245`)

A `@media` query has exactly one input — the viewport — and nothing inside a document can change it. A width on a container is not a viewport. So `specimen.viewport.width` renders the subject in a document whose viewport IS that width, and the subject's own breakpoints fire.

- **It is the inside of a frame, not a second host.** It is linked from nothing, carries no rail and no chrome, and is embeddable only by its own origin (`-244`).
- **It follows the scheme of the page that hosts it** (`-242`), from the same two inputs in the same precedence: an explicit `?scheme=` beats a stored preference, and a stored preference wins when nothing is asked for. The light state is measured FIRST as the control, because a frame hard-coded to dark satisfies both dark arms.
- **It stays behind the admin session** (`-244`, `-245`). It is served to the operator who may read the hosting page, refuses a name the app does not declare, and answers an anonymous caller with **404** — the answer the page itself gives. `specimen` is an ordinary page component type, so a `specimen` carrying a `viewport` on a public page draws a frame that answers 404 to an anonymous reader. Opening the route to the public would be a new criterion and a new access decision.

### A specimen's chosen width constrains a WIDTH, and the page says so (`-079`)

Tailwind's responsive variants are MEDIA queries: they answer the browser viewport, not the width of the box a component is drawn in. A specimen constrained by a container therefore keeps the layout of the reader's own browser, and that is honest **only if disclosed**. `-079` asserts the disclosure by testid, so it survives a rewrite of the wording. It does NOT assert that the layout fails to reflow, which would outlaw an implementation that genuinely reflows.

### The Components page reads ONE source (`-133`)

`/design-system/components` is the page whose subject is the **operator's** config. The index, the specimens and the `:name` domain are one set: `app.components[].name` for the app the console is **mounted on** (`usageFacet`, `src/domain/models/app/design/design-system-usage-facet-service.ts`). A card cannot name a template the route would refuse, because the set that admits the name is the set that drew it.

`-133` asserts that contract by taking neither side from a list:

- the **linked** set is read off the rendered index's `href`s;
- the **admissible** set is the fixture app's own `components[]`;
- a name in neither — the console's own templates included — is refused with 404 rather than an empty card.

A surface whose domain is resolved at request time needs a spec that resolves it the same way: a criterion that restates such a domain as a literal is a second source of truth.

### A rail's sections are visible to the scroll-spy (`-116`)

The rail addresses sections by `id`; the scroll-spy finds them by `[data-design-section]`. `-074` and `-087` assert that every rail entry RESOLVES, and `-116` sweeps every railed page for the other half: that the spy can see each section it is meant to mark. `-046` proves the MECHANISM — an entry brings its section into view, and exactly one entry carries `aria-current` — on one page, Voice.

### Where a card's own guidance comes from

`-050` puts a component's `components[].guidance` beside its specimen. The card is a row of the usage read, and it reaches the guidance through a second read, nested in the row: a `{ system }` binding whose query carries `$record.name` (`ADMIN-DESIGN-SYSTEM-FACETS-021`, `APP-PAGES-SYSTEM-ROWS-TEMPLATE-007`). Copying the raw `usage` / `when` / `dont` onto a usage row would publish one operator sentence in a second, unsplit shape from a second endpoint. The cost is one request per card, bounded by the number of templates an operator writes by hand.

### `-081` names no URL

A heavy component's card is collapsed on the index, and its way in is a **sub-route**, `/design-system/components/:name`, its segment constrained by `page.params` over the same usage rows the index draws, so an unknown name answers **404**. It is not a query on the index: `PageQueryProp` REQUIRES an `enum`, and `resolvePageQueryValues` clamps any supplied value into it, which keeps the response space at `enum.length`, keeps a caller's text out of every `$query.<name>` substitution site, and keeps `visibility.query` able to name the resolved state. A component's name is the operator's own word, so there is no static enum to clamp it to.

The criterion says none of that. It asserts the link's own `href` followed COLD, which is what distinguishes an address from a click handler that expands the card in place, and that the address is not the index.

### Implementation References

- **Pages**: `src/admin/config/pages/design-system/` (one `*.page.json` per page, with its specimens beside it)
- **Sidebar**: the Design group's rows in the `console-shell` template (`src/admin/config/components/console-shell.ts`), `src/domain/models/app/admin/admin-data-nav.ts`
- **Theme layer**: `src/infrastructure/css/theme/default-theme-layer.ts`
- **Usage read**: `src/domain/models/app/design/design-system-usage-facet-service.ts`
- **Frame validation**: `src/domain/models/app/design/design-console-component-validation.ts`
- **Shared probes**: `specs/admin/_theme-probes.ts`
- **Guard**: every page takes the same admin-tier 404 guard. `-004` sweeps every console page and every component page, **derived from the fixture's `components[]`**, and `-007` sweeps every page's body for table data and env values. Both sweeps carry an explicit population **floor**, so neither can quietly shrink.

### Not specified here

- The engine's component-type and field-type catalogue, documented by `sovrium docs components`.
- The share flow's own behaviour — `share.md`.
- The brand, type-scale and contrast content of the Foundations and Brand pages — `foundations.md`, `brand.md`.
- **What the Overview page itself says** — [`overview.md`](overview.md). This story keeps the section's structure: the Design group, its pages, the guard and the flat render.
- Brand facts with no home in config: the Brand page renders only config-derived facts — "generated from config, cannot go stale" is the page's contract.

---
