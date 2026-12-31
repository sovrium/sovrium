# Per-Engine-Type Component Styling, Colour Ramps and Numeric Scales

> **Feature Area**: Design — restyling the components Sovrium itself draws, and the typed homes a default palette needs
> **Schema**: `src/domain/models/app/design/components.ts` (`design.components`), `src/domain/models/app/design/ramps.ts` (`design.ramps`), `src/domain/models/app/design/spacing.ts` (`design.spacing`), `src/domain/models/app/design/motion.ts` (`design.motion`), `src/domain/models/app/design/color-roles.ts` (role values), `src/domain/models/app/design/colors.ts` (what a colour value may be), `src/domain/models/app/components/guidance.ts` (`components[].guidance`)
> **E2E Specs**: `specs/design/design-components.spec.ts`
> **Decision**: [DEC-086](../../decisions.md)

---

## Overview

`props.className` restyles **one node**.
An operator who wants every button in their app to have square corners should not repeat a
class list at every call site, where a missed one raises no error.

`design.components` restyles a component **type**. It is keyed by **engine component type** — `button`,
`table`, `dialog` — and carries four fields per type: `parts`, `variants`, `states`
and `replace`.

### Guidance lives on the template

`components[].guidance` holds a template's usage prose (`usage`/`when`/`dont`), beside the
template it describes, so a rename cannot half-apply. The published design-system document
carries it under `$extensions.components`, a record of component name → guidance.

### Why `design.components` is a closed Struct

The same trap, avoided the same way `TypeScaleSchema` avoids it. A `Schema.Record`
would let an operator write `buton:` or `dataTable:`, be told the config is **valid**, and
ship an app that ignored every class under that key with nothing anywhere saying so.

The engine type set is enumerable, so it is a `Schema.Struct` over `ENGINE_COMPONENT_TYPES`
— derived from the same `allComponents` tuple the component union is built from, so a type
added there is styleable without a second edit. Two types are excluded, each for a stated
reason:

| Excluded          | Why                                                                                                                                                                              |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `command-palette` | It emits no visible markup server-side — a config block and its runtime, with the overlay built in the browser on the first ⌘K. No engine-owned element exists to carry a class. |
| `customHTML`      | The author supplies the markup. There is no engine-owned element to attach a class to, and no stable part vocabulary to name one by, so an entry could only ever be a no-op.     |

Two typing details are load-bearing rather than cosmetic.
The type list and the state vocabulary are typed as **literal unions**, not `string`:
widened, the built struct emits an index signature that validates correctly at runtime while
offering an author no completion and accepting a typo at compile time. And the engine-type
list is re-exported through an app-root module (`engine-component-types.ts`) so the design
models never depend on the page models — widening the ESLint boundary rule would grant every
design model access to every page model, a far larger permission than "the design key needs
to know which component types exist".

### The state vocabulary is closed

Every state name maps to exactly **one** Tailwind variant, so the engine can apply it
mechanically: `hover`, `focusVisible`, `disabled`, `focus`, `open`, `active`, `selected`,
`checked` and `invalid`.

`focus` and `focusVisible` are both present rather than collapsed. Naming one key `focus`
and quietly emitting `focus-visible:` would be the schema lying about what it does, and the
two are genuinely different: `focus` fires on a programmatic or mouse focus, `focus-visible`
only on the keyboard path the accessibility floor guards.

**A render-computed state is deliberately absent.** `loading` and `pressed` have no Tailwind
variant — the renderer branches on them. Admitting one would put two mechanisms under one
key, half applying through the cascade and half through a code path, and an author could not
tell which kind they had written until one silently did nothing.

**State classes are written WITHOUT their state prefix**; the engine adds it. A repeated
prefix produces `hover:hover:bg-…`, which generates no CSS at all, so it is refused by name
rather than accepted. Other variants stay legal and are prefixed along with the token:
`md:bg-x` under `hover` becomes `hover:md:bg-x`.

### What an operator cannot override, and why

The floor is applied **after** the operator's classes, which is the whole reason it is a
separate layer rather than part of the recipe `replace: true` drops. Everything in this list
stays true whatever the operator writes:

| Non-overridable                                    | Why it is not negotiable                                                                                              |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `focus-visible:*` — the focus ring                 | `ring-0` is a legal class list and the single most damaging one an operator can ship: a keyboard user loses the page. |
| `disabled:*` — the disabled affordance             | A control that looks enabled and does nothing is worse than one that looks disabled.                                  |
| A colour and its `-fg` pair, and their AA contrast | The pairing carries the contrast guarantee; breaking one half silently breaks the ratio.                              |
| Hit target ≥ 44px                                  | WCAG 2.2 § 2.5.8. Already pinned as `design.density.floors.hit`.                                                      |
| `aria-*` attributes and roles                      | Not styling. A class list is not the place to change what a component IS.                                             |
| `motion-reduce:*`                                  | A vestibular-disorder accommodation, not a taste.                                                                     |
| The 83 role token NAMES                            | Renaming a role breaks every recipe that reads it; retuning its VALUE is exactly what `colorRoles[].value` is for.    |
| The `parts` list of each type                      | A part is an element the renderer owns. An invented part name is refused at validate.                                 |
| The Sovrium element mark                           | Trademark. See `TRADEMARK.md`.                                                                                        |

An operator restyles; they cannot degrade. That is the guarantee this table states.
`APP-DESIGN-COMPONENTS-003` is the executable half of it for the four types whose focusable
element is the component root, and `-008`/`-009` for the one non-root part the floor reaches.

#### The per-part half, and exactly how far it reaches

`componentFloorFor` covers `button`, `input`, `textarea` and `link`, and that boundary is
precise rather than arbitrary: a type is in the ROOT table when its recipe puts the focus
affordance on the SAME element that receives `className`. Flooring any other type's root
would be inert decoration.

Every other focusable engine type paints its ring on an INNER part, which no `className`
reaches, so the floor has a per-part half. `componentPartFloorsFor` returns a per-PART
table, `resolve-component-classes.ts` gives a named part its own floor layer, and `baseProps`
(`island-form-components.tsx`) forwards `designClasses`, `designFloor` and `designReplace`
together. The root needs neither of the last two: its recipe is dropped and its floor applied
SERVER-side, inside the `className` the island already receives. An inner part is built by the
island itself, so the island is the only place those two decisions can be taken.

**Exactly one part is floored: `select.trigger`** — the authoritative table is
`PART_FLOOR` in `src/presentation/design/component-floor.ts`. The entry
rule has three clauses, all checked against the island's REAL
rendered DOM rather than against the schema:

1. the component really renders an element for that exact part name;
2. that element is the one that takes keyboard focus — not a wrapper around it, since a
   `focus-visible:` rule on a wrapper never fires;
3. the styling channel actually reaches it, i.e. the island reads that part out of the
   serialised `designClasses` map.

Clause 3 is why the others are absent:
`checkbox`, `switch`, `date-picker`, `slider` and the overlays **do not read `designClasses`
at all**, so no operator declaration reaches their parts and a floor there would protect
nothing — there is no way to write the `ring-0` it would have to overrule. `tabs` reads the
map but exposes only `list` and `panel`, neither of which takes focus; its tab triggers are
unreachable. A _searchable_ select is the same shape one level down: it swaps the trigger for
a combobox input inside a group whose focus treatment is scoped to the GROUP, so `trigger`
does not name the focusable element there either. Each becomes eligible the moment its island
reads the part map, and not before — an entry keyed on a part that fails a clause is dead
config that reads as coverage, which is worse than an honest absence.

`APP-DESIGN-COMPONENTS-008` and `-009` are the executable half, both on `select.trigger`.
Each leads with a DELIVERY CONTROL rather than with the ring, for the reason `-003` gives: a
ring assertion passes just as happily when the operator's whole declaration never arrived,
because the recipe's own ring is still painting. Asserting that the SAME block's other class
took effect is what makes the ring assertion mean "applied and overruled" rather than "never
applied". `-009` is the sharper of the two — under `replace: true` there is no recipe focus
block left to paint by accident, so any ring it sees can only have come from the floor.

### `oklch()` is a colour value; `var()` is not

`ColorValueSchema` admits `oklch(…)`. Sovrium's own neutral and semantic ramps are written
in it, so a schema that refused it could never become the home for the platform's default
palette — and it is the only widely-shipped space in which a ramp retunes by lightness
without the hue shifting underneath.

`var(` and `color-mix(` stay refused, and not out of squeamishness about newness. Both are
**references**, not values: they resolve against the cascade, so nothing that reads a config
can know what colour they name — not the contrast checker, not the DTCG export, not the
design-system document an agent is handed. The refusal message names the alternative and
cites ADR-032, so an author is sent to the modelling decision rather than hunting for a
syntax fix.

### Three typed homes the default palette needs

Three keys hold what Sovrium's own default palette declares beyond single colours.

**`design.ramps`** — ordered lightness ladders keyed by ramp name, over a closed eleven-step
set (`50`…`950`). A step's value is a colour literal **or a reference to another ramp's
step** (`neutral-200`), which is what replaces the `var()` chains the default uses to alias
its semantic ramps. Not `design.colors`: that record is unordered, carries no grouping, and
emits author tokens (`--color-<name>`) rather than ramp declarations, so overloading it
would make one key mean two emissions with nothing to tell them apart.

**`design.colorRoles[].value` / `.dark`** — a role says what it **resolves to**, not
only what it is for. An entry carrying a value DEFINES the token, so the cross-key rule does
not require it to pre-exist in the palette; an entry carrying only prose still must name
a declared one. The default's 40 role tokens have no palette entry at all, so without this
the key could hold the ramps and not the roles pointing at them — half a palette, and the
missing half is the half every surface reads. `dark` is a field of the same entry rather
than a parallel map, because a role's two values are one decision and two maps keyed by the
same names could drift apart in silence.

**`design.spacing` and `design.motion`** — the numeric ladders. A size, its leading, its
weight and its tracking are one decision, taken under a named rung of `typeScale`.

### Open keys, closed guarantees

The ladder keys and `design.ramps`' names are **open** records, and deliberately: a ladder
step becomes a Tailwind utility suffix (`--spacing-96` makes a `96` step real), so closing
the set would make this schema stricter than the thing it configures, forbidding names
Tailwind itself accepts. A ramp name is the author's own.

Openness never means a silent drop. Every one of these records keys on a plain
`Schema.String` — which can never fail, so nothing is ever deleted — and the key **shape**
is checked at the record level, where a malformed key survives to be NAMED along with the
ladder it was written under. Where the vocabulary IS enumerable (ramp steps, component
types, state names) the set is closed instead, and a typo is reported by name at the decode
boundary.

### Part names are a closed vocabulary per type

The domain holds one registry of part names per engine type (plus `markdown`, below), and the
renderers read their part names FROM it: a renderer that wants a new part adds it to the
registry first, or its own part type does not compile. `design.components` refuses an unknown
part at decode, under `parts` and under every `variants` entry and every `states` entry,
naming the component, the key and the parts that type has (`APP-DESIGN-COMPONENTS-020` for
the `states` half).

`root` is a part of every type. A type whose renderer never applies the root's classes is a
rendering gap of its own, not a reason to refuse the key that names it.

Two surfaces keep the open vocabulary: a component node's own `classes` and a page's
`markdown.classes`.

### Restyling by element, and restyling articles once

`text` draws thirteen elements (`p`, `span`, `h1`…`h6`, `label`, `pre`, `kbd`,
`blockquote`, `code`) through one component type, so `parts.root` reaches all of them and
`variants` is keyed by the instance's own variant, not by its element. A rule meant for every
section title (a mark before each `h2`) had to be repeated on every node. `text.elements` is
keyed by the element the node draws, closed over the same thirteen names, and layers between
the type's `parts.root` and the instance's variant:

recipe < `parts.root` < `elements.<tag>` < `variants.<v>.root` < `states.*.root` <
node `classes` < `props.className` < floor

so an explicit variant, an interaction state and the instance all still beat a rule about
the element's kind.

`markdown` joins the keys of `design.components` without being an engine component type. It
takes the vocabulary a page's `markdown.classes` takes — the frame's regions and the article's
prose parts — and sits one layer UNDER the page's own block, so a site with several content
directories in two languages states its article look once and a page still departs from it.

---

## US-DESIGN-DESIGN-COMPONENTS: Per-Engine-Type Component Styling, Colour Ramps and Numeric Scales

**As a** developer or operator configuring a Sovrium app,
**I want to** restyle every instance of an engine component type from config, express my
palette as ramps and roles, and be told by name when I write something that would style
nothing,
**so that** the look of an app is a decision I make in one place rather than one I repeat at
every call site — and so that I cannot accidentally degrade the app while doing it.

### Configuration

```yaml
design:
  # Ordered lightness ladders. A step is a literal, or a reference to another
  # ramp's step — the `var()` chains in the emitted CSS are derived from these.
  ramps:
    neutral: { '50': 'oklch(0.985 0 0)', '500': 'oklch(0.56 0 0)', '950': 'oklch(0.14 0 0)' }
    info: { '50': neutral-50, '500': neutral-500 }

  # A role says what it RESOLVES TO, and what it is for.
  colorRoles:
    background:
      value: neutral-50
      dark: neutral-950
      usage: The page ground. Never a fill on a control.

  # The numeric ladders. Each step name becomes a utility suffix.
  spacing: { '0': 0px, px: 1px, '0-5': 0.125rem, '4': 1rem }
  motion:
    durations: { fast: 120ms, base: 180ms }

  # Classes on the components the ENGINE draws, keyed by component TYPE.
  components:
    button:
      parts: { root: rounded-none tracking-tight }
      variants:
        destructive: { root: border-2 }
      # Written WITHOUT the state prefix — the engine adds it.
      states:
        hover: { root: bg-neutral-800 }
      # Drop Sovrium's recipe rather than layering over it. The floor still applies.
      replace: false
    # A part the type does not have is refused at validate, naming the parts it has.
    code:
      parts: { frame: rounded-xl, copy: rounded-full }
    # Every `text` drawn as an h2, between the type's root and the variant.
    text:
      elements: { h2: mt-12 tracking-tight }
    # Every markdown article, once. A page's own `markdown.classes` wins over it.
    markdown:
      parts: { heading2: mt-12 text-2xl, calloutNote: border-l-4 }

# An app's OWN reusable templates carry their guidance, not their styling.
components:
  - name: section-header
    type: container
    guidance:
      usage: A titled band introducing a page section.
      when: Use above any section carrying more than three children.
      dont: Never nest one inside another — the heading levels collide.
    children:
      - { type: text, element: h2, content: $title }
```

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                                                                                    | Status |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-COMPONENTS-001        | An empty `design` renders exactly the body that no `design` renders, and a declared style renders a different one                                                                                                                                                            | ✅     |
| APP-DESIGN-COMPONENTS-002        | A declared class reaches the component in the SSR markup and survives the island's hydration                                                                                                                                                                                 | ✅     |
| APP-DESIGN-COMPONENTS-003        | The accessibility floor beats an operator's `focus-visible:ring-0`, while their other classes still apply                                                                                                                                                                    | ✅     |
| APP-DESIGN-COMPONENTS-004        | An unknown component type and a doubled state prefix are refused at boot, naming the offender                                                                                                                                                                                | ✅     |
| APP-DESIGN-COMPONENTS-005        | `replace: true` drops the recipe surface; omitting it layers over the recipe                                                                                                                                                                                                 | ✅     |
| APP-DESIGN-COMPONENTS-006        | `oklch()` reaches the stylesheet; a `var()` colour is refused with a message naming `design.colorRoles[role].value` as the way to follow another colour                                                                                                                      | ✅     |
| APP-DESIGN-COMPONENTS-007        | Ramps, role values and the numeric ladders boot; an unresolved ramp reference is refused, listing the declared ramps                                                                                                                                                         | ✅     |
| APP-DESIGN-COMPONENTS-008        | The accessibility floor covers a focusable part that is not the component root, while the operator's other part classes still apply                                                                                                                                          | ✅     |
| APP-DESIGN-COMPONENTS-009        | `replace: true` drops the recipe from a non-root part without dropping that part's focus ring                                                                                                                                                                                | ✅     |
| APP-DESIGN-COMPONENTS-010        | `replace: true` on `item` drops the row recipe and keeps only the declared classes, as it does for `button`                                                                                                                                                                  | ✅     |
| APP-DESIGN-COMPONENTS-011        | `replace: true` on `sidebar` drops the box's ground and ink and keeps the declared classes, while the rail still narrows it and the phone drawer still opens and closes                                                                                                      | ✅     |
| APP-DESIGN-COMPONENTS-012        | `replace: true` on `tabs` drops the strip and panel recipes after hydration, keeps the fill layout, and the root carries the same classes before and after the island mounts                                                                                                 | ✅     |
| APP-DESIGN-COMPONENTS-013        | `design.components.text.elements.h2` adds its classes to every `text` drawn as an `h2`, and to no other element                                                                                                                                                              | ✅     |
| APP-DESIGN-COMPONENTS-014        | An element's classes layer after the type's `parts.root` and before the instance's own classes, which still win a conflict                                                                                                                                                   | ✅     |
| APP-DESIGN-COMPONENTS-015        | An element a `text` cannot draw is refused at boot, naming it and the elements a `text` draws, and `elements` on another type is refused                                                                                                                                     | ✅     |
| APP-DESIGN-COMPONENTS-016        | `design.components.markdown` restyles the prose of every markdown page and collection article, set once for the app                                                                                                                                                          | ✅     |
| APP-DESIGN-COMPONENTS-017        | A page's own `markdown.classes` layers after `design.components.markdown` and wins a conflict, on that page only                                                                                                                                                             | ✅     |
| APP-DESIGN-COMPONENTS-018        | A part a component does not have is refused by `sovrium validate` and at boot, under `parts` and under a variant, naming the component, the part and the parts it has                                                                                                        | ✅     |
| APP-DESIGN-COMPONENTS-019        | Every part the engine draws is accepted, including a code block's `copy`, a table of contents' `linkActive` and the prose parts `codeCopy` and `tocLinkActive`                                                                                                               | ✅     |
| APP-DESIGN-COMPONENTS-020        | A part a component does not have is refused under a state, as it is under `parts`                                                                                                                                                                                            | ✅     |
| APP-DESIGN-COMPONENTS-021        | A `text` with `element: kbd` is drawn as a `<kbd>` and takes `design.components.text.elements.kbd`, not the `span` entry                                                                                                                                                     | ✅     |
| APP-DESIGN-COMPONENTS-022        | An author's `focus-visible:outline-*` classes on a link or a button draw on keyboard focus, from the node's classes or from `design.components`; a link or button with no author outline keeps the engine's own focus indicator, and a mouse press draws no keyboard outline | ✅     |
| APP-DESIGN-COMPONENTS-023        | The `invalid` state follows the refusal the form reports (`aria-invalid="true"`), not the browser's constraint check: an empty required field is not styled on load, a refused field is, and the style leaves with the refusal                                               | ✅     |
| APP-DESIGN-COMPONENTS-024        | A link whose own classes or whose `design.components.link` focus state remove the underline is not underlined on keyboard focus, and the engine's focus ring still marks it; a link that sets no focus style keeps the engine's focus underline                              | ✅     |
| APP-DESIGN-COMPONENTS-025        | A badge and an alert take the classes of `variants.<name>` for the variant they render in (`badgeVariant`, `alertVariant`), after `parts.root`, and `variants.default` when none is set, as a button does                                                                    | ✅     |
| APP-DESIGN-COMPONENTS-026        | A comments thread and a comment count carry the `comments` entry on their root, and the thread its own `props.className` after it, before and after the island mounts                                                                                                        | ✅     |
| APP-DESIGN-COMPONENTS-027        | A progress bar and a skeleton carry their entry and then their own `props.className` on their root, so an entry can recolour a progress track the app's `muted` colour has made invisible                                                                                    | ✅     |
| APP-DESIGN-COMPONENTS-028        | A field specimen names itself `field-specimen` and carries its entry and then its own `props.className` on its root                                                                                                                                                          | ✅     |
| APP-DESIGN-COMPONENTS-029        | A colour role with a `value` defines its colour token, following a ramp step when it names one, so the colour utilities of that name paint in it, and its `dark` value in dark mode                                                                                          | ✅     |
| APP-DESIGN-COMPONENTS-030        | The stylesheet carries the classes of entries for the types the app draws, including types drawn only in the browser, and none of an entry whose type nothing draws                                                                                                          | ✅     |
| APP-DESIGN-COMPONENTS-031        | A page of a multilingual app carries no copy of the `design.components` entries of types it does not draw                                                                                                                                                                    | ✅     |
| APP-DESIGN-COMPONENTS-032        | The buttons, toggle group and menu the engine draws in an event calendar, a filter bar and a spreadsheet take the `button`, `toggle-group` and `context-menu` entries, under the host's own part, which still wins a conflict                                                | ✅     |
| APP-DESIGN-COMPONENTS-033        | A date picker's and a filter bar's panel says which side of its trigger it opened on, so an entry can give it the same gap above and below                                                                                                                                   | ✅     |
| APP-DESIGN-COMPONENTS-034        | An entry wins without `!` over the engine's own placement styles: a button inside a container, a marquee's row, a matrix table's row line                                                                                                                                    | ✅     |
| APP-DESIGN-COMPONENTS-035        | A switch, a calendar, a select and an accordion carry their entry, then their own classes, on their root in the page as served, before any script runs, as they do once mounted                                                                                              | ✅     |
| APP-DESIGN-COMPONENTS-036        | A badge in a mode (`variant: status` or `contrast`) takes `variants.<mode>` after its tone's entry, and the mode's classes win where the two set the same thing                                                                                                              | ✅     |
| APP-DESIGN-COMPONENTS-037        | A colour role whose name is not a colour name (kebab-case, starting with a letter) is refused by validate and at boot, naming it                                                                                                                                             | ✅     |
| APP-DESIGN-COMPONENTS-038        | A ramp step that leads back to itself through other steps is refused by validate and at boot, naming the steps of the loop in order                                                                                                                                          | ✅     |
| APP-DESIGN-COMPONENTS-039        | A role's `dark` value paints a palette colour that has no dark value, and a role with only a `dark` value must name a colour the palette declares                                                                                                                            | ✅     |
| APP-DESIGN-COMPONENTS-040        | A colour a role defines tints an alert of that tone, as a palette colour does                                                                                                                                                                                                | ✅     |
| APP-DESIGN-COMPONENTS-041        | An alert whose `alertVariant` names a colour the design declares takes that colour's tint, as an alert naming it in `props.variant` does; an alert naming neither draws untinted                                                                                             | ✅     |
| APP-DESIGN-COMPONENTS-042        | A `card` or `kpi` entry's padding wins without `!` over the engine's block padding, on a card with a footer too, and a card's own `className` still wins over the entry                                                                                                      | ✅     |
| APP-DESIGN-COMPONENTS-043        | An `event-calendar` entry wins without `!` over the calendar's own stylesheet: a line it draws under each day shows under every day, the last week included                                                                                                                  | ✅     |
| APP-DESIGN-COMPONENTS-044        | A focused control paints no band of the background colour around itself; an entry's own keyboard outline on a link or a button is its only indicator; an entry that removes the outline gets the engine's indicator back                                                     | ✅     |
| APP-DESIGN-COMPONENTS-045        | `design.components.command` styles the palette's panel, search box, group names, rows and keycaps, and its highlighted row through `states.selected`, on the built-in palette and a placed one                                                                               | ✅     |
| APP-DESIGN-COMPONENTS-046        | A tab trigger, a toggle-group item and a toggle carry their label in `data-label`, and a class may read it with `attr(data-label)`, so a heavier current label moves no neighbour                                                                                            | ✅     |
| APP-DESIGN-COMPONENTS-047        | A list row and a board card whose click opens the page being read are marked current, and take the list's and the board's `states.current` entry; no other row or card does                                                                                                  | ✅     |
| APP-DESIGN-COMPONENTS-048        | A toast with a `title` draws it in an element of its own before the message, a status toast draws its variant's icon hidden from assistive technology, and the `toast` entry's parts reach both                                                                              | ✅     |
| APP-DESIGN-COMPONENTS-049        | A toast raised by an action's `onSuccess.toast` with a `title` shows the title as a placed toast does, translated when it is a `$t:` key                                                                                                                                     | ✅     |
| APP-DESIGN-COMPONENTS-REGRESSION | An operator restyles every button, cannot remove the focus ring, and is named for every otherwise-silent mistake                                                                                                                                                             | ✅     |

### Entry reach over the engine's own styles (041–043)

The promise behind `-034`, extended: an entry written without `!` wins over every style the
engine adds on its own, and loses only to the node's own `className`.

- **`-041`, the alert's tint.** The tint follows the variant the alert renders in, read the way
  `design.components.alert.variants` reads it: `alertVariant`, else the older top-level
  `variant`, else `props.variant`. Out of scope: the `variants.<tone>` entry classes of an alert,
  which `-025` already covers.
- **`-042`, card padding.** A card with a footer, and a KPI tile, are padded by the entry as a
  plain card is. Out of scope: the padding of a sliced
  card's own parts (the footer band keeps its `p-(--card-spacing)`, a header and content their
  inline padding); the `--card-spacing` rhythm between the parts; a gallery's cards, which take
  the gallery's `card` part, not the `card` entry; `size: sm`, which follows the same rule and
  needs no separate criterion; and the look of a card or KPI with no entry, which does not change.
- **`-043`, the event calendar.** FullCalendar's own stylesheet, and the engine's calendar
  theming, sit outside the layer order and include `!important` border resets on every day cell,
  so an entry loses to them whatever it declares. Out of scope:
  the date picker's `calendar`, a different type drawn by another library; FullCalendar's
  structural geometry (positions and sizes the grid needs to lay out), which an entry is not
  promised to move; the classic theme's palette file, which is not loaded; and the look of a
  calendar with no entry, which does not change. The promise is about what paints a day, an event
  or a header: borders, grounds, ink, radii.
- **The kit's `!` workaround keeps working.** An entry that already wins with `!` must not start
  losing once the engine's rules move: a rule moved into a lower layer while keeping its
  `!important` would beat even an `!` utility (important declarations reverse the layer order).

### Design hooks asked by a brand kit (044–049)

Each need for a key is answered without one: the design's existing route is made to work, or the
engine's default is changed.

- **`-044`, the focus band.** Out of scope: the ring's colour contrast; the dev badge, drawn only
  by `sovrium dev`. No `focusIndicator` key: the form of a focus mark is reached through the
  type's `focusVisible` state.
- **`-045`, the command palette.** Parts: `input`, `groupLabel`, `item`, `shortcut`; `root` is the
  panel. Out of scope: search behaviour, sources and the opening shortcut.
- **`-046`, a tab's label.** Tabs, toggle groups and toggles. Out of scope:
  navigation-menu entries; any attribute other than `data-label`, which
  stays refused inside `attr(`.
- **`-047`, the current row.** A list row, and a board card through the `kanban` part `card`.
  No `selected` key (the row's link already says which row is current) and no `check` element
  (a `before:` mark on the current row draws one). Out of scope: the tree, which marks its
  selected node already; picking several rows.
- **`-048`, `-049`, the toast.** Parts `icon`, `title`, `description`. No `icon` key: a design that
  wants no icon hides the part. Out of scope: position and duration.

The rule that keeps focus visible once a design draws its own outline, and the ring that shows at
once, are `US-DESIGN-KEYBOARD-FOCUS` ([keyboard-focus.md](keyboard-focus.md)).

### Implementation References

- **Engine type list**: `ENGINE_COMPONENT_TYPES` in `pages/components/component-types/index.ts`, derived from the private `allComponents` tuple. Re-exported through `src/domain/models/app/engine-component-types.ts` so the design models satisfy the layer boundary without widening it.
- **State vocabulary**: `COMPONENT_STATE_VARIANTS` in `design/components.ts` maps each state name to the one Tailwind variant it emits. `as const` is required: a widened key type turns the `states` struct into an index signature.
- **Class-list safety**: every layer reuses `TailwindClassListSchema`, so the `url(` / `image-set(` / `attr(` / `expression(` / `@import` refusal holds at all three depths rather than only the first.
- **Cross-key rules**: `validateColorRoleReferences` (relaxed for value-bearing entries) and `validateRampReferences` in `design-validation.ts`, bundled into the LAST existing `Schema.check` in `src/domain/models/app/index.ts` like every sibling rule — that file already carries ~17 chained filters, and each additional link pushes TypeScript's deep-instantiation depth over the limit and collapses `App` to `never`.
- **Union error messages**: `RampStepRefSchema` uses a `Schema.makeFilter` rather than `isPattern` so the message quotes the value back. Inside a union, a failure reports the config path and each branch's message; without the value in the text, an author is told where to look and not what was wrong.

`design.ramps` emits nothing of its own: ramp steps are reachable through a role, whose `value`
and `dark` define its colour token (APP-DESIGN-COMPONENTS-029, DEC-1806).

---

## Coverage Summary

| User Story                  | Title                                                              | Status |
| --------------------------- | ------------------------------------------------------------------ | ------ |
| US-DESIGN-DESIGN-COMPONENTS | Per-Engine-Type Component Styling, Colour Ramps and Numeric Scales | ✅     |
