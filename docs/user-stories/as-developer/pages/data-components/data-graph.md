# Data Graph

> **Feature Area**: Pages - Graph Component (layered node-link drawing over a bound graph)
> **Schema**: `src/domain/models/app/pages/components/component-types/data/graph/index.ts#graphFields`
> **E2E Specs**: `specs/pages/data-components/data-graph/`

---

## Overview

`graph` draws a **layered node-link diagram**: ordered columns of nodes, with the edges between
them. Its nodes and edges are both read from one system endpoint, and the columns are declared —
`kinds`, a heading, optionally a field to band by and a field to order by — so an author says what
belongs where and the geometry follows.

It serves the console's **Map** lens: _how_ access reaches a resource, as a path a reader can
follow with a finger.

### Why no existing component can express it

- **`chart` cannot.** `ChartTypeSchema` is `bar | line | pie | area | donut | scatter`, and every
  one of those plots a VALUE against an axis. A node-link drawing plots neither — its geometry
  comes from the edges. Asking for one out of `chart` means a seventh `chartType` to which every
  other option on the component is meaningless.
- **`matrix` does not, although it reads the SAME wire.** A matrix crosses two sets and draws the
  intersection, so a pair with no edge is a visible empty cell. A graph draws the edges
  themselves, so a pair with no edge is nothing at all. Same body, two readings: the Matrix lens
  answers _"who reaches what"_, the Map lens answers _"how"_.

### It IS an island, where `matrix` is not

The two components read the same endpoint and make opposite calls.

A `matrix` is a static drawing of a read — nothing on it is dragged, typed into or re-fetched — so
it renders server-side and adds not one byte to the client bundle. A `graph` has **selection**: a
node is focused, `Enter` selects it, the reach set lights up, everything outside it dims, and the
selected id is published on the shared-filter bus. Every one of those is client state that changes
after the document has been delivered. So the drawing is mounted as a lazy island (`React.lazy`, its
own `ISLANDS` entry, its own `ISLAND_MOUNT_CEILINGS` baseline).

**That difference does not reach the accessible twin.** The twin is rendered server-side, in the
first response, in both components — so a reader with no scripting, and a crawler, still receive
every fact the drawing carries. The island adds selection to a page that already works.

### Where the engine uses it

The console's Organisation page, drawing the Map lens over the shipped
`GET /api/admin/organisation/graph` (`src/domain/models/api/admin/organisation/graph.ts`). Every
vocabulary that read owns — twelve node kinds, five edge kinds, `family`, `level`, `state`, `ops`,
`viaOpenRung` — stays in the CONFIG, never in the schema. `kinds: ['person', 'agent']`,
`groupBy: 'family'` and `sortBy: 'level'` name that endpoint's own words, so they are open
strings; closing them would mean a second endpoint with a different node vocabulary could not be
drawn at all.

Exactly three things are closed, and all three because the **renderer** enumerates them: `layout`
(it draws each one), `selection.mode` (it implements each behaviour) and `selection.reach` (a
traversal direction is platform vocabulary where the edges walked are not). `sortDirection` is
closed too, and it is the SHARED `SortDirectionSchema` rather than a fourth enum — see
_Named decisions_ below.

### Two layouts over one component

`layout` selects which declaration the drawing reads, and there are two:

- **`layered`** reads `columns[]` — an ordered partition of every bound node, drawn left to right
  with the edges between the columns. This is the **Map** lens.
- **`lanes`** reads `lanes` — one row per lane node, each followed by the chain of stations
  reachable from it. This is the **Processes** lens, and it is the same component because it is the
  same wire, the same twin, the same selection machinery and the same four reads. Only the
  placement differs.

The key `layout` does not name is **not** merely ignored: declaring `columns` and `lanes` together
is refused BY NAME at boot. See _Named decisions_ for why that one is a refusal where a stray
`rowsKey` is a silent strip.

### The DOM contract

The first block holds for both layouts; the two after it are the parts each layout owns alone.

| Element                             | Contract                                                                                                   |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `[data-component-type="graph"]`     | the component root, emitted by the shared component renderer                                               |
| `[data-island="graph"]`             | the island marker: selection is client state, so the drawing hydrates                                      |
| `[data-graph-drawing]`              | the drawing. `role="img"` + `aria-label` when `label` is set; `aria-hidden="true"` when it is not          |
| `[data-graph-node="<nodeId>"]`      | one per drawn node, `tabindex="0"` when `selection` is declared                                            |
| `[data-graph-node-kind="<kind>"]`   | on every drawn node, naming the bound graph's own kind                                                     |
| `[data-graph-node-state="<state>"]` | on a drawn node that CARRIES a state, naming it. **Absent when the node carries none** — see below         |
| `[data-graph-edge="<edgeId>"]`      | one per edge whose BOTH endpoints were drawn. An edge with an undrawn endpoint is absent                   |
| `[data-graph-legend]`               | the key, rendered INSIDE `[data-graph-drawing]` and only when `legend: true`                               |
| `[data-graph-selected="true"]`      | on the one selected node                                                                                   |
| `[data-graph-reached="true"]`       | on every node and edge inside the reach set of the selection                                               |
| `[data-graph-dimmed="true"]`        | on every node and edge outside it                                                                          |
| `[data-graph-twin]`                 | the accessible twin: a real `<table>`, ALWAYS rendered, never `aria-hidden`                                |
| `[data-graph-twin-row="<nodeId>"]`  | one row per DRAWN node — its name, its kind, its group, and the nodes it reaches                           |
| `[data-graph-empty]`                | the `emptyMessage`, rendered INSTEAD of the drawing when nothing is admitted. NOT used for a degraded read |
| `[data-graph-degraded]`             | rendered when the body's `degraded[]` is non-empty, naming each unresolved source                          |

Under `layout: 'layered'` only:

| Element                         | Contract                                                                                                     |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `[data-graph-column="<index>"]` | one per declared `columns[]` entry, in the DECLARED order, carrying its `label` as `data-graph-column-label` |
| `[data-graph-band="<value>"]`   | one band per distinct `groupBy` value within a column, wrapping the nodes it holds                           |

Under `layout: 'lanes'` only. Neither `[data-graph-column]` nor `[data-graph-band]` is emitted —
which is the assertion that tells a lanes drawing apart from a renderer that ignored `layout`:

| Element                        | Contract                                                                              |
| ------------------------------ | ------------------------------------------------------------------------------------- |
| `[data-graph-lane="<nodeId>"]` | one per drawn lane node, in the drawn order, wrapping that lane node AND its stations |
| `[data-graph-station="<n>"]`   | on each station, `n` its 0-based position ALONG ITS OWN LANE's chain                  |
| `[data-graph-lane-label]`      | the spine heading — `lanes.label`, drawn once above the identity gutter               |
| `[data-graph-station-label]`   | the station-track heading — `lanes.stations.label`, drawn once above the track        |

**`data-graph-node-state` is absent, never `"active"`, when the node carries no state.** This is
not a formatting choice. `GET /api/admin/organisation/graph` omits `state` entirely when the pause
ledger could not be read, precisely so that _"this automation is running"_ and _"this read could
not tell"_ do not share a spelling — its own projection says so in as many words. A renderer that
defaulted the attribute to `active` would re-introduce the collapse the producer went out of its
way to avoid, and an operator would read a healthy lane over an outage.

### Named decisions — deliberate, not oversights

- **`columns[].kinds` and `columns[].label` are BOTH required.** Every key of `MatrixAxisSchema`
  next door is optional, and these two are not. On a single axis, "omit the filter" defensibly
  means "admit everything"; in an ORDERED PARTITION of the same node set, two columns each
  admitting everything draw every node twice, in two places, connected to itself — a config
  nobody means. And the accessible twin groups its rows BY COLUMN, so an unnamed column is an
  unnamed group. The tempting fallback, naming a column after the kinds it admits, is worse:
  `person, agent` is the endpoint's vocabulary leaking into the operator's reading where
  `Principals` is the word the author meant. Neither half alone is a column, so neither is
  expressible — the `MatrixCellFlagSchema` rule applied to a whole column. `columns` **itself**
  stays optional, like every top-level field: a graph declaring none renders its empty state
  rather than refusing to boot.
- **`layout` is closed at two members**, for the plain reason that the renderer draws two layouts: a
  value it cannot draw is refused at boot naming the value.
- **`lanes` is its own key, not `columns` with two entries.** A lanes drawing has an identity gutter
  and a station track, and it draws two headings. It is not a two-entry `columns` on three counts.
  (1) **Arity.** `columns` is an array precisely because a layered drawing has no fixed number of
  them; reading entry 0 as the spine and entry 1 as the track leaves entries 2..n with **no reading
  at all**. (2) **`sortBy` on entry 1 would be expressible and wrong** — see the next decision. (3)
  **`label` would mean two different things**: a column's heading names a partition of every bound
  node, where the station track's heading names a track drawn once and populated per lane.
- **Stations carry NO ordering key, and lanes do.** The sharpest line in the declaration. A lane's
  stations are already ordered **by the graph**: station `n + 1` is the node the edge out of
  station `n` arrives at, so the order is topology and a `sortBy` would let a config contradict the
  edges it was drawn from. The lane SPINE is the opposite case and gets `sortBy` + `sortDirection`
  for it: lanes have no structural order among themselves — the producer emits them in whatever
  order it derived them — so a spine drawn in source order reads correctly by luck and inverts
  silently the day that changes, which is the hazard `columns[].sortBy` already exists to answer.
- **The station walk names no edge kind**, and does not need to. It follows any edge arriving at a
  node the track admits. The edges that can match are exactly the edges whose target is a station,
  so the filter falls out of the geometry — the same argument that says there is no `edgeKinds`
  key. A drawing whose stations are `['step']` walks `step` edges without the platform ever
  learning that word.
- **`layout: 'lanes'` with no `lanes` key renders the EMPTY STATE**, exactly as `layout: 'layered'`
  with no `columns` does. Not a refusal, and that is mechanical rather than preferred: relating a
  `layout` **value** to a sibling key's presence needs a per-branch refinement hook
  `buildComponentUnion` does not have, and the key-pair table in `component-xor-rules.ts` matches
  on presence rather than on a value.
- **Declaring `columns` AND `lanes` together IS refused**, by name, at boot — in
  `component-xor-rules.ts`, at the one decode boundary that reaches boot, `sovrium validate`, the
  `design-system` command and the `--watch` reload. That file's own criterion is what decides it:
  an inert key is the right default and is refused only when what the author BELIEVES diverges
  silently. An ignored `format` costs nothing; an ignored `columns` means an author wrote a full
  three-column partition, with kinds and headings and orderings, and finds none of it on a page
  that otherwise looks correct. That is the `children` case, so it gets the `children` answer.
- **No marker for a publicly-triggered lane.** The bound graph carries a `trigger` edge into the
  lane from the `open` node, but a lanes drawing admitting only lane and station kinds never draws
  the `open` node, and an edge exists in the drawing only when both its endpoints do.
- **`selection.mode` is closed at one member.** `'multiple'` is **undefined**: two selected nodes
  leave the reach set ambiguous between the union and the intersection of their reaches.
- **There is no edge filter.** An edge is drawn if and only if BOTH its endpoints are drawn, and
  the columns are the only thing deciding which nodes are drawn. A Map whose columns admit no
  `automation` node therefore draws no `step` edge without anybody declaring that. An `edgeKinds`
  key would duplicate a rule that already holds, and would let two halves of one config disagree —
  a column admitting a kind whose only edges the filter excludes is a node drawn with nothing
  attached to it.
- **`sortDirection` reuses the SHARED `SortDirectionSchema`** from
  `src/domain/models/app/pages/components/data-source.ts`, not a graph-specific enum. The shared
  node carries **no `identifier`**, only `title` and `description`, so nothing leaks into another
  type's Configuration table.
- **No DB-table `dataSource` arm.** A node-link drawing over DB rows has no defined meaning, and
  the argument is one step stronger than the one `matrix` makes: a matrix at least has two axes a
  table could conceivably supply, where a graph needs to know which rows are NODES, which are
  EDGES, and which two columns of an edge row address a node. Nothing in a `tables[]` declaration
  says any of that, so the arm would decode and then draw an empty canvas.

### Where the accessible twin lives

The twin lives INSIDE this component, exactly as `matrix`'s does: a real, keyboard-reachable table of the
nodes the drawing shows and the nodes each one reaches. It is never delegated to a neighbouring panel fed
by the shared-filter bus. The twin is the **primary artifact** and the drawing is the second reading.

---

## US-PAGES-DATA-COMPONENTS-DATA-GRAPH-COLUMN-RENDERING: Column rendering

**As a** developer,
**I want to** lay the nodes of one bound graph into ordered columns I declare by kind, heading,
band and order, with the edges drawn between them,
**so that** an operator can follow how access reaches a thing rather than looking a pair up in a
grid.

### Configuration

```yaml
pages:
  - id: organisation
    name: organisation
    path: /organisation
    components:
      - type: graph
        dataSource:
          system:
            endpoint: /api/admin/organisation/graph
        layout: layered
        columns:
          - kinds: [person, agent]
            label: Principals
            groupBy: kind
          - kinds: [role, team, open]
            label: Grant sources
            sortBy: level
            sortDirection: desc
          - kinds: [table, page, form, bucket, agent-resource]
            label: Resources
            groupBy: family
        selection:
          mode: single
          reach: downstream
        legend: true
        label: How access reaches each resource
        emptyMessage: No configuration to map.
```

The array's **order is the drawing's order**, left to right — the one piece of information a pair
of named axes could not have carried, and the reason `columns` is an array here where `matrix` has
two named keys.

`sortDirection: desc` is load-bearing rather than decorative: ascending by `level` puts `viewer`
(10) above `owner` (90), which is the ladder upside down, and the whole drawing is built on that
reading.

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                                                 | Status |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-GRAPH-001               | `type: 'graph'` decodes, the page boots, and the drawing mounts as an island                                                                                                                                              | ✅     |
| APP-PAGES-GRAPH-002               | One column renders per declared `columns[]` entry, in the DECLARED order                                                                                                                                                  | ✅     |
| APP-PAGES-GRAPH-003               | A column admits exactly its `kinds`; a node no column admits is not drawn at all                                                                                                                                          | ✅     |
| APP-PAGES-GRAPH-004               | `groupBy` bands a column, one band per distinct value of that node field                                                                                                                                                  | ✅     |
| APP-PAGES-GRAPH-005               | `sortBy` + `sortDirection: desc` orders a column most-privileged first, not in source order                                                                                                                               | ✅     |
| APP-PAGES-GRAPH-006               | An edge is drawn exactly when BOTH its endpoints were drawn, and never otherwise                                                                                                                                          | ✅     |
| APP-PAGES-GRAPH-007               | The read carries the CALLER's credentials: a member gets no drawing, not somebody else's                                                                                                                                  | ✅     |
| APP-PAGES-GRAPH-COLUMN-REGRESSION | An operator opens the page and reads a banded, ordered map of their own configuration                                                                                                                                     | ✅     |
| APP-PAGES-GRAPH-043               | Draw each node as a small card, named `graph-node`, its box on the card ground edged in the faint foreground ring, with the edges in the border colour and the column headings in the muted foreground                    | ✅     |
| APP-PAGES-GRAPH-044               | Ring a selected node in the ring colour, and no other node                                                                                                                                                                | ✅     |
| APP-PAGES-GRAPH-045               | With a design whose base radius is zero, node boxes have square corners and every edge runs horizontally and vertically, turning at right angles; otherwise the boxes keep their rounded corner and the edges their curve | ✅     |

> **The graph follows the design's corner (DEC-1841).** There is no `edgeShape` key: an app « square everywhere » says so with `design.radius.base: 0`. Node boxes take the design's base corner; with a zero corner, edges are drawn as horizontal and vertical runs. The lanes layout's connectors are straight.

### On the shadcn/ui anatomy (`-043`, `-044`)

shadcn/ui ships no node-link drawing, so the graph is drawn in its vocabulary. Each node, `data-graph-node`, carries `data-slot="graph-node"` and is drawn as a small Card: its box filled with the card ground and edged by the foreground at a tenth of its strength, its kind's shape beside its label. Edges are drawn in the border colour at one and a half pixels, and the column headings, `graph-column-label`, are written in the muted foreground (`-043`). A selected node is ringed in the ring colour, two pixels wide, and no other node is; a paused node keeps its dashed edge and a disabled one its reduced weight (`-044`). The drawing is SVG.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/graph/schema.ts` -> `GraphColumnSchema`, `GraphDataSourceSchema`, `GraphLayoutSchema`
- **Wire**: `src/domain/models/api/admin/organisation/graph.ts`

---

## US-PAGES-DATA-COMPONENTS-DATA-GRAPH-LANE-RENDERING: Lane rendering

**As a** developer,
**I want to** draw one row per mechanism, followed by the chain of steps that mechanism actually
runs,
**so that** an operator can read what an automation DOES, in order, rather than inferring it from a
list of action names.

This is the console's **Processes** lens, and it is the second layout of the same component: the
same wire, the same accessible twin, the same selection machinery, the same four reads. Only the
placement differs.

### Configuration

```yaml
pages:
  - id: organisation
    name: organisation
    path: /organisation
    components:
      - type: graph
        dataSource:
          system:
            endpoint: /api/admin/organisation/graph
        layout: lanes
        lanes:
          kinds: [automation]
          label: Mechanism
          sortBy: label
          stations:
            kinds: [step]
            label: Trigger → steps → writes
        selection:
          mode: single
          reach: downstream
        label: What each automation does, in order
        emptyMessage: No process to map.
```

### Where a station's position comes from

**From the edges, and from nowhere else.** The producer emits one `step` edge per action, the
first from the automation node and every later one from the previous step:

```
automation:invoice-run → step:invoice-run:0 → step:invoice-run:1 → step:invoice-run:2
```

So a lane is a **path**, and its stations are recovered by walking that path forward from the lane
node. Two things follow, and both are load-bearing:

- **There is no `sortBy` for stations**, because the graph has already answered the question a
  sort key would ask. Offering one would let a config contradict the edges it was drawn from.
- **The walk names no edge kind.** It follows any edge arriving at a node the station track
  admits, and the only edges that can do that are the ones between an automation and its steps.
  The filter falls out of the geometry — the same reason this component has no `edgeKinds` key.

A one-action automation makes a path of length 1, which is indistinguishable from a star. That is
why the fixture below declares a **three**-action automation: with fewer, a walk bug and an
emission-order bug cannot be told apart, and the spec would pass on either.

### A lane with no state is not a lane that is running

`GET /api/admin/organisation/graph` emits `state: 'active'` explicitly when it read the pause
ledger, and **omits the key entirely** when it could not — its own projection says why, in as many
words: asserting that nothing is paused on the strength of a read that failed is the one thing the
`degraded[]` contract exists to refuse.

A lanes drawing inherits that and must not flatten it. `data-graph-node-state` is therefore
**absent** on a lane whose state the wire did not carry, never `"active"`. The visual weight
follows: `paused` is drawn dashed and `disabled` is drawn muted, where a state the read could not
determine is drawn in the resting weight **beside a degraded notice** naming `automation-state` —
so the operator sees both that the lane looks ordinary and that the source saying so was
unreadable.

A lane's two identity lines are its node's `label` and, under it, its `detail` — and neither has a
length the layout can bound, because both are strings the read produced. They are therefore **held
inside the gutter**: a line too long for it is clipped at the gutter's edge rather than drawn on
across the station track. Nothing is lost to the clip — the pointer title carries the full string,
and the accessible twin prints it whole — and the same bound applies to a station's own label inside
its own box, and to a node label in the layered layout.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                      | Status |
| ------------------------------- | ---------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-GRAPH-033             | `layout: 'lanes'` draws one lane per admitted lane node, and no column anywhere                | ✅     |
| APP-PAGES-GRAPH-034             | Each lane holds exactly its OWN stations, in the order the edge chain puts them                | ✅     |
| APP-PAGES-GRAPH-035             | A lane's state reaches the drawing and tells `active`, `paused` and `disabled` apart           | ✅     |
| APP-PAGES-GRAPH-036             | An unreadable pause ledger leaves the state ABSENT: a lane is not drawn as healthy             | ✅     |
| APP-PAGES-GRAPH-037             | `layout: 'lanes'` declaring no `lanes` renders the empty state, and the app still boots        | ✅     |
| APP-PAGES-GRAPH-038             | The twin carries the chain as text: each row names its lane and the station it reaches next    | ✅     |
| APP-PAGES-GRAPH-039             | Selecting a lane marks its whole chain and dims every other lane                               | ✅     |
| APP-PAGES-GRAPH-042             | A lane sub-line longer than the gutter is held inside it, never drawn across the station track | ✅     |
| APP-PAGES-GRAPH-LANE-REGRESSION | An operator reads what each automation does, in order, and which ones are not running          | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/graph/schema.ts` -> `GraphLanesSchema`, `GraphLaneStationsSchema`, `GraphLayoutSchema`
- **Producer**: `src/application/use-cases/admin/organisation-graph-projection.ts` -> `automationNodes`, `automationEdges`
- **Text bounds**: `src/presentation/islands/graph/graph-text-clip.tsx` -> `GutterClip`, `BoxClip`

---

## US-PAGES-DATA-COMPONENTS-DATA-GRAPH-SELECTION-AND-REACH: Selection and reach

**As a** developer,
**I want to** let a reader select one node and see exactly what it reaches, with everything else
dimmed,
**so that** a drawing dense enough to be worth making stays readable one question at a time.

### What crosses the bus, and what does not

Selecting a node does two separable things, and only one of them leaves the component:

- **Internal.** The reach set is computed in the island, the nodes and edges inside it are marked,
  and everything outside is dimmed. None of this is published. A subscriber receiving _"the 41
  nodes downstream of this one"_ would be receiving a rendering decision, and could not act on it.
- **Published.** The selected node's **id**, and nothing else, on the channel `publishes.bindTo`
  names, under `publishes.param`.

This is why `reach` is configured on `selection` rather than being a property of the publisher.

`reach: 'downstream'` answers _"what can this principal reach"_ and walks with the arrows;
`'upstream'` answers the mirror question from a resource — _"who can reach this"_ — and `'both'` is
the whole connected component around the node.

The shared-filter bus is a request-param bus, so there is an outgoing request to read only where
something SUBSCRIBES. `GET /api/admin/organisation/graph` takes `?node=<id>` and echoes it back as
`appliedNode`, so the spec's fixture declares a sibling grid bound to the channel.

APP-PAGES-GRAPH-013 asserts what is PUBLISHED rather than what a neighbouring panel does with it:
what a grid does with a narrowed body belongs to the specs that own the bus.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                  | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-GRAPH-008                  | With `selection` declared, nodes are focusable in DOM order                                | ✅     |
| APP-PAGES-GRAPH-009                  | `Enter` and `Space` each select the focused node                                           | ✅     |
| APP-PAGES-GRAPH-010                  | Selecting marks every node and edge in the downstream reach set                            | ✅     |
| APP-PAGES-GRAPH-011                  | Selecting dims every node and edge OUTSIDE the reach set                                   | ✅     |
| APP-PAGES-GRAPH-012                  | `reach: 'upstream'` walks the mirror direction from the same node                          | ✅     |
| APP-PAGES-GRAPH-013                  | Selecting publishes the node id under `publishes.param`, and the reach set crosses nothing | ✅     |
| APP-PAGES-GRAPH-SELECTION-REGRESSION | A reader selects a principal, reads what it reaches, and selects a resource to invert it   | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/graph/schema.ts` -> `GraphSelectionSchema`, `GraphReachSchema`
- **Bus**: `src/domain/models/app/pages/components/data-source-publishers.ts` -> `SharedFilterPublisherSchema`
- **Keyboard contract**: `specs/admin/console/dashboard/a11y-keyboard.spec.ts` (the console's existing contract this inherits)

---

## US-PAGES-DATA-COMPONENTS-DATA-GRAPH-ACCESSIBLE-TWIN: Accessible twin

**As a** developer,
**I want to** have every fact the drawing carries also exist as a real table beneath it,
**so that** a node-link diagram is readable by somebody who cannot see a node-link diagram — which
is the only condition under which shipping one is defensible at all.

### The contract, and why `label` is the switch

A node-link diagram is not accessible by itself. There are two states and no third:

- **`label` present** — the drawing is `role="img"` carrying it as its `aria-label`, so a
  screen-reader user meets **one named figure** instead of a canvas of shapes with no text in it.
- **`label` absent** — the drawing is `aria-hidden`, and the twin carries the facts **alone**. An
  unnamed figure announced as a figure is noise; silence plus a real table is the better reading.

The twin is **never optional, in either state**. It is the primary artifact, not a fallback, which
is why no config key can switch it off — and why it lives inside this component rather than being
delegated to a neighbouring panel. It enumerates every drawn node, its kind, the column it sits in,
and the nodes it reaches, and every row is keyboard-reachable.

### Why the legend is INSIDE the drawing

`matrix` refused a legend, and the argument is right there: it draws three glyphs from a closed
platform vocabulary, one of which prints its own meaning, so a legend would be prose explaining a
figure that is `aria-hidden` whenever `label` is omitted.

A graph's shape vocabulary is the **bound endpoint's** and is open-ended — twelve node kinds on
the one shipped wire, each drawn as a shape a reader cannot decode from the drawing alone. Three
marks can be learned from the twin; twelve shapes cannot. So `graph` has one, and it renders
**inside** `[data-graph-drawing]`, inheriting its `aria-hidden` state. That is containment rather
than a silent no-op: a visual key for a visual figure is correctly hidden alongside the figure it
keys, and stays visible to a sighted reader in both of `label`'s states. Its entries are derived
from the kinds the declared columns admit, never authored, so it cannot drift from what is drawn.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                        | Status |
| ------------------------------- | ------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-GRAPH-014             | `label` present: the drawing is `role="img"` carrying it as the accessible name                  | ✅     |
| APP-PAGES-GRAPH-015             | `label` absent: the drawing is `aria-hidden` and exposes no accessible name                      | ✅     |
| APP-PAGES-GRAPH-016             | The twin is a real table and renders in BOTH states, never `aria-hidden`                         | ✅     |
| APP-PAGES-GRAPH-017             | The twin has exactly one row per DRAWN node, naming the column that node sits in                 | ✅     |
| APP-PAGES-GRAPH-018             | Each twin row names the nodes its node reaches: the edges exist as text, not only as lines       | ✅     |
| APP-PAGES-GRAPH-019             | Every twin row is keyboard-reachable                                                             | ✅     |
| APP-PAGES-GRAPH-020             | `legend: true` draws the key inside the drawing, hidden exactly when the drawing is              | ✅     |
| APP-PAGES-GRAPH-TWIN-REGRESSION | The same map read twice (once as a named figure, once as the table alone) carries the same facts | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/graph/fields.ts` -> `label`, `legend`
- **Precedent**: `docs/user-stories/as-developer/pages/data-components/data-matrix.md` (the same contract on the other lens)

---

## US-PAGES-DATA-COMPONENTS-DATA-GRAPH-EMPTY-AND-DEGRADED-READS: Empty and degraded reads

**As a** developer,
**I want to** tell an empty map, a sparse one and a broken read apart at a glance,
**so that** an operator never reads calm where the truth is an outage.

### Why these are four states and not one

`GET /api/admin/organisation/graph` carries a required `degraded[]`: sources that could not be
resolved, so their contribution is **missing rather than empty**. Its own schema records why the
distinction is load-bearing — a missing `team_member` read silently turns _"Lea Fontaine bridges
Sales and Office"_ into _"nobody bridges anything"_, which is a finding that quietly disappears.

A graph inherits that hazard and must not flatten it:

- **empty** — the read succeeded and no column admits a single node. There is no geometry to draw,
  so `emptyMessage` renders INSTEAD of the drawing. This is the honest quiet state.
- **sparse** — the read succeeded, nodes land in columns, and no edge connects any drawn pair. The
  DRAWING renders, with its nodes and no lines. Collapsing this into _empty_ would hide a set of
  resources nobody has been granted, which is a **finding**, not a blank. A table nobody has been
  granted is one that declares no `permissions` block; an empty grant list (`read: []`) is refused
  when the config loads.
- **degraded** — the read succeeded and named an unresolved source. The drawing renders what it
  has, and the unresolved sources are named beside it. `emptyMessage` is **not** used.
- **malformed** — an edge names an endpoint the body does not carry. The wire's own schema calls
  this a producer bug and says a schema cannot express the cross-field reference that would catch
  it. The component drops the edge and keeps drawing; a map that crashes on one bad edge tells the
  operator nothing about the ninety good ones.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                          | Status |
| ----------------------------------- | ---------------------------------------------------------------------------------- | ------ |
| APP-PAGES-GRAPH-021                 | No column admitting a node renders `emptyMessage` and no drawing                   | ✅     |
| APP-PAGES-GRAPH-022                 | Nodes present but no edge between them draws the NODES, not the empty state        | ✅     |
| APP-PAGES-GRAPH-023                 | A degraded read names each unresolved source and is not drawn as empty-but-healthy | ✅     |
| APP-PAGES-GRAPH-024                 | An edge whose endpoint is absent from the body is dropped, and the drawing renders | ✅     |
| APP-PAGES-GRAPH-DEGRADED-REGRESSION | The four reads stay tellable apart from each other                                 | ✅     |

### Implementation References

- **Wire**: `src/domain/models/api/admin/organisation/graph.ts` -> `adminOrganisationGraphResponseSchema.degraded`
- **Schema**: `src/domain/models/app/pages/components/component-types/data/graph/fields.ts` -> `emptyMessage`

---

## US-PAGES-DATA-COMPONENTS-DATA-GRAPH-SCHEMA-REFUSALS: Schema refusals

**As a** developer,
**I want to** have a graph I have mis-declared refused when the app boots,
**so that** I meet my mistake at `sovrium validate` rather than as a drawing that renders the
wrong thing, or nothing, with no error anywhere.

### What is refused, and what is merely lost

Refused at boot: an empty `columns` array; a column with an empty `kinds` list; a column carrying
only one of its two required keys; a `lanes` with no station track, or carrying only one of its
spine's two required keys; an empty `endpoint`; a DB-table `dataSource`; a `publishes` missing
either half; **declaring `columns` and `lanes` together**; and any closed-set value outside its
set — `layout`, `selection.mode`, `selection.reach`, `sortDirection`.

One of those is worth its own note.

**`columns` beside `lanes` is refused where a stray `rowsKey` is stripped**, and the difference is
not inconsistency. It is `component-xor-rules.ts`'s own criterion: an inert key is the right
default, and it is refused only when what the author believes diverges in silence. An ignored
`rowsKey` costs nothing — the drawing renders from the documented default. An ignored `columns`
means an author wrote a full partition and finds none of it on a page that otherwise looks
correct, with no symptom pointing at the cause.

**Not** refused: the app schema is not `strictKeys`, so an unrecognised key on a graph binding —
`rowsKey`, the word an author reaching for the shared rows-list vocabulary would write — is
**silently stripped**. The drawing renders from the default `edges` and nothing says the key was
ignored. That is a platform-wide property rather than a graph one; it is pinned in the unit tests
beside the schema.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                           | Status |
| ------------------------------------ | ----------------------------------------------------------------------------------- | ------ |
| APP-PAGES-GRAPH-025                  | An empty `columns` array is refused at boot                                         | ✅     |
| APP-PAGES-GRAPH-026                  | A column with an empty `kinds` list is refused rather than read as "admit nothing"  | ✅     |
| APP-PAGES-GRAPH-027                  | A column with `kinds` and no `label` is refused at boot                             | ✅     |
| APP-PAGES-GRAPH-028                  | An empty `dataSource.system.endpoint` is refused at boot, naming the offending path | ✅     |
| APP-PAGES-GRAPH-029                  | A DB-table `dataSource` is refused rather than decoding and drawing nothing         | ✅     |
| APP-PAGES-GRAPH-030                  | A `publishes` carrying `bindTo` and no `param` is refused at boot                   | ✅     |
| APP-PAGES-GRAPH-031                  | A `layout` the renderer cannot draw is refused at boot, naming the value            | ✅     |
| APP-PAGES-GRAPH-032                  | A closed-set value outside its set is refused wherever one is declared              | ✅     |
| APP-PAGES-GRAPH-040                  | A `lanes` carrying a spine and no station track is refused at boot                  | ✅     |
| APP-PAGES-GRAPH-041                  | A graph declaring both `columns` and `lanes` is refused at boot, naming both keys   | ✅     |
| APP-PAGES-GRAPH-REFUSAL-REGRESSION   | Every mis-declaration is met at boot, and the valid config beside it still draws    | ✅     |
| APP-PAGES-GRAPH-REFUSAL-REGRESSION-2 | The two lanes mis-declarations are met at boot, and a valid lanes config draws      | ⏳     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/graph/schema.ts`
- **Unit tests**: `src/domain/models/app/pages/components/component-types/data/graph/schema.test.ts`
