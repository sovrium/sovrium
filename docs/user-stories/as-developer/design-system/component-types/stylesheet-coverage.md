# Design System — stylesheet coverage

> **Feature Area**: Design System — the stylesheet an app is served covers the component types it declares, and nothing it does not
> **E2E Spec**: `specs/design-system/component-types/stylesheet-coverage.spec.ts`
> **Source**: `src/infrastructure/css/native-free-compiler.ts` (`resolveNativeFreeCandidates`), `src/infrastructure/css/generated-css-assets.generated.ts` (`CORE_CSS_CANDIDATES`, `COMPONENT_CSS_GROUPS`, `BUILTIN_CSS_CANDIDATES`), `scripts/build/generate-css-assets.ts`

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-COVERAGE: Stylesheet coverage

**As a** schema author,
**I want to** have every component my app renders fully styled, in every state a reader can put it in, while downloading only the styles for the component types my app declares,
**so that** a page of text does not pay for a calendar, a grid and a chart it never shows — and a grid, a date picker or a command palette never arrives half-styled because its recipes were pruned with them.

### Overview

The stylesheet is compiled per app from a **candidate list**: a utility is emitted only when its class is on the list. The whole built-in corpus, every recipe the binary ships, compiles to 347,932 bytes under the default design.

The generator attributes each built-in class to the component types whose rendering reaches it: a **core** set every page needs, the operator console's own set, and one group per signature of types. The compiler serves the core set plus the groups of the component types the app declares, plus whatever classes the config authors itself. Compiled under the default design:

| App                                            | Stylesheet | Against the whole corpus |
| ---------------------------------------------- | ---------- | ------------------------ |
| the whole built-in corpus                      | 347,932 B  | 0                        |
| a page of text (heading, paragraph, container) | 261,749 B  | −25%                     |
| the hello-world template                       | 261,749 B  | −25%                     |
| the crm template                               | 297,214 B  | −15%                     |

A page of text and the hello-world template weigh the core set alone: every type they declare is a type the engine's own pages already place, so it is core.

Two things can go wrong with a narrowed list, and this story guards both:

1. **A rendered class loses its rule.** A component reaches a runtime state nobody looked at — an open column menu, a flipped month, a chart tooltip, a portaled popup — and a class it renders there was attributed to no type the app declares. The element arrives with its class and nothing paints. Every criterion below opens those states and then checks **every class token in the document** against the served stylesheet. A token counts as a finding only when the **reference stylesheet** — the whole built-in corpus compiled under the app's own design — has a rule for it; classes that are not utilities at all (FullCalendar's, recharts', the editor's) have no reference rule and cannot be findings.
2. **An undeclared type is still served.** The classes the generator attributes to a type the app never declares — and to no type it does declare — must be absent from the served stylesheet. The check first keeps only the classes the reference compiles to a rule (an identifier the engine never mints is absent from any stylesheet and proves nothing), requires at least five to survive, and then requires the served stylesheet to have none.

The reference compile needs no seam: compiling the candidate list resolved for **no app** yields the whole built-in corpus, by contract: the test fleet's generic pre-compiled stylesheet must stay a superset of every app's. Every server in this story compiles fresh (`SOVRIUM_CSS_FILE` emptied), because the suite's pre-compiled default stylesheet is that generic corpus and would mask the narrowing.

Four facts the criteria pin on the way:

- A type declared only inside a reusable component template (`components:`, placed by name) counts as declared — the walker that collects the types resolves templates rather than stopping at the reference.
- The stylesheet is **per app, not per page**: a reader who moves from a text page to a grid page without reloading the document (a sidebar with client-side navigation) finds the grid styled by the stylesheet they arrived with, at the same address.
- The command palette and the toast region are core: a page that places a `command` or a `toast` renders them styled whatever else it declares.
- The component types the engine's own pages place — the default home, the not-found page and the error page — are core, so an app that declares none of them still gets those pages styled.

### Acceptance Criteria

| Spec ID                                                 | Criterion                                                                                                                                                                                                                   | Status |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-001        | A page of text is styled, and is served none of the grid, calendar or chart recipes                                                                                                                                         | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-002        | A grid, a board, a calendar and a chart stay styled through their runtime states — a sorted column, cards in columns, a flipped month, a hovered bar's tooltip                                                              | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-003        | A dialog, a sheet, a popover, the command palette and a toast are styled while open, the portaled popup's classes included                                                                                                  | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-004        | A select, a date picker, a combobox, a switch, a one-time code and a rich-text editor are styled while in use — an open listbox, an open calendar grid, a filtered option list, a toggled switch, a typed digit, a bold run | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-005        | A type declared only inside a reusable component is styled, its own recipes are served, and an undeclared type's recipes are not                                                                                            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-006        | A grid reached by client-side navigation from a text page is styled by the same stylesheet, at the same address                                                                                                             | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-007        | The pages the engine draws itself, the default home and the not-found page, are styled for an app that declares none of the types they place                                                                                | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-008        | An app that declares no form is served none of the classes only form fields use, and a stylesheet smaller by at least that group; an app with a form is served them all and its form renders styled                         | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-REGRESSION | Every app is served a stylesheet that styles what it declares and omits what it does not (regression)                                                                                                                       | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                          | Spec file                                                         |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------- |
| APP-DESIGN-SYSTEM-COMPONENT-TYPES-STYLESHEET-001 .. -007 + -REGRESSION | `specs/design-system/component-types/stylesheet-coverage.spec.ts` |

### How a class is judged

Both stylesheets are parsed by the browser's own CSS parser — the served one through `document.styleSheets`, the reference through a constructed stylesheet — and walked through every `@layer`, `@media` and `@supports` block. A token has a rule when some selector contains `.` followed by the token's CSS-escaped form and then a selector boundary, so `p-2` is not satisfied by `.p-20` or `.p-2.5`. The class tokens are read from every element in the document after the state is opened, portaled popups included, which is why each criterion runs the check **with the state open** rather than after closing it.

The undeclared-type classes come from the generator's attribution groups: the classes of every group that includes the undeclared type and includes no declared type.

### Implementation References

- **Candidate resolution**: `resolveNativeFreeCandidates(app)` in `src/infrastructure/css/native-free-compiler.ts` — the core set plus the groups whose types intersect the declared types, plus the app's own `className` / `classes` / `design.components` tokens; it keeps the whole built-in corpus for no app, for the operator console and for any app whose types cannot be read.
- **Declared types**: a walker over every page's component tree that resolves `components` templates and descends `children` and responsive variants.
- **Engine pages**: the component types placed by the default home, not-found and error page configs in `src/presentation/render/page/default-page-configs.ts` are read by the generator and attributed to the core set, like the synthesized `command` and `favorites-button`.
- **Attribution**: `COMPONENT_CSS_GROUPS` in `src/infrastructure/css/generated-css-assets.generated.ts`, written by `scripts/build/generate-css-assets.ts` from `scripts/lib/css-attribution.ts`; `CSS_ATTRIBUTED_TYPES` lists every type that holds a group.
- **Both compile paths honour the list**: the native PostCSS pipeline through `makeScanlessSource` (`@source inline(...)`) and the pure-JS engine through `compileCSSNativeFree`, so a server from source and the compiled binary serve the same stylesheet.
- **Sibling budget**: `ADMIN-ECO-PAGE-WEIGHT-006` in [`../../../as-business-admin/ecoconception/default-render-page-weight.md`](../../../as-business-admin/ecoconception/default-render-page-weight.md) caps the bytes of the stylesheet alone on a page of text.
