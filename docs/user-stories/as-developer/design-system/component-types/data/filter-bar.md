# Design System — `filter-bar`

> **Feature Area**: Design System — the UI kit's cross-component filter control
> **Schema**: `src/domain/models/app/pages/components/component-types/data/filter-bar.ts`
> **E2E Spec**: `specs/design-system/component-types/data/filter-bar.spec.ts`
> **Decision**: [DEC-025](../../../../decisions.md) — customization through the
> design block only; the component ships finished

---

## Overview

`filter-bar` is the cross-component filter
control: one filter, many views.

`dataSource.filter[]` narrows a component before the page loads, where a reader
cannot touch it, and a grid's own filter narrows that grid and nothing else. A
`filter-bar` filters a table, a KPI strip and a chart over the same records at once.

The category's v1 token STYLING contract stays in
[`../data-gaps.md`](../data-gaps.md). This file carries `filter-bar`'s own
behavioural claims.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-DATA-FILTER-BAR: one filter, many views

**As a** schema author,
**I want to** put one filter control on a page and have every data-bound
component on it narrow together,
**so that** a table, a KPI strip and a chart over the same records answer the
same question, and a reader can lift a condition the page opened with.

### It publishes; it does not read

A filter bar has no `dataSource` of its own, and that is the design rather than
an omission: it holds a condition set, not rows. It publishes on the
SHARED-FILTER CHANNEL that already exists — the same `bindTo` namespace a
`select` uses through `publishes`, and the one a subscriber names in
`dataSource.bindTo` beside `sharedFilter`. So every data-bound component that can
merge a shared param bag subscribes to a filter bar
with no change of its own.

What it publishes is one param, `filter`, holding the JSON filter expression the
records endpoint already parses (`?filter={"and":[…]}`, see
`parseFilterParameter`). One param and not one per condition, because the
conditions are a TREE — a combinator over leaves — and a flat bag cannot say
which leaves an `or` groups. `-006` reads that directly: an `or` has to widen the
result set where an `and` narrows it, and a bar that flattened the tree would
publish an intersection under an `or` label.

`publishes.bindTo` is required, with no default. A bar with no channel narrows
nothing, and unlike an unread styling key that is not inert — it is a control a
reader will operate and watch do nothing. Guessing the bar's own `props.id` is
the mistake `SharedFilterPublisher.param` documents at length, one namespace
over.

Every criterion that concerns the filter therefore reads the SUBSCRIBER's rows,
not the published attribute: asserting the attribute proves the bar talks, and
only asserting the grid proves anything listens. `-007` reads a second
subscriber over the same channel, which is the claim that separates this type
from the grid's own overlay.

### `fields` is declared, not derived

The bar has no table binding, so it cannot introspect a schema; the author names
the filterable fields and what KIND each is. That is more writing than deriving
would be, and it is also the only shape that works when the subscribers are two
different tables sharing a channel — which the shared-filter mechanism already
permits and a derived field list would refuse.

`kind` is four categories rather than the forty-odd field types, because the
only things the bar decides from it are which operators to offer and what
control to draw for the value, and those collapse to four answers. The names
match the categories the grid's own builder already sorts field types into
(`islands/data-table/island/filter-operators.ts`), so the bar and the overlay
offer the same operators for the same field.

A `conditions[]` entry naming a field the bar does not offer is refused BY NAME
at boot in `component-xor-rules.ts` — a cross-key rule an open struct cannot
carry, so it is checked there rather than claimed in the schema and never
enforced.

### Which components subscribe

The subscriber half is `use-shared-filter.ts` (and its lazy twin), which every data island reads: `table`, `kanban`, `calendar`, `gallery`, `chart`, `kpi`, `timeline` and the `list` drawn through `listDisplay.itemTemplate`. The one shape with no island, a `list` drawn through a `children` row template, follows the channel through the server: its rows are expanded under the channel's conditions, and redrawn and swapped in place when the channel changes (`-034`, `-035`).

### The operators are the server's

`eq neq contains gt lt gte lte in` — `FilterOperatorSchema`, what
`dataSource.filter[]` accepts and what the SQL WHERE builder executes — plus
`starts with` and `between`. A bar offers nothing the records endpoint cannot
execute: a filter the endpoint dropped would validate and narrow nothing.

### Configuration

```yaml
components:
  - type: filter-bar
    publishes:
      bindTo: invoices-filter
    combinator: and
    conditions:
      - { field: status, operator: eq, value: paid }
    fields:
      - name: status
        label: Status
        kind: select
        options:
          - { value: paid, label: Paid }
          - { value: due, label: Due }
      - { name: amount, label: Amount, kind: number }
      - { name: client, label: Client, kind: text }

  # A people directory's Online / Offline choice, from app-wide presence
  - type: filter-bar
    publishes:
      bindTo: people
    online:
      onlineLabel: Online
      offlineLabel: Offline

  # Every subscriber on the channel narrows with it, with no change of its own
  - type: table
    dataSource:
      table: invoices
      bindTo: invoices-filter
      sharedFilter: {}
    columns:
      - { field: client, label: Client }
      - { field: amount, label: Amount }
```

### Acceptance Criteria

| Spec ID                                             | Criterion                                                                                                                                                                                                                                              | Status |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-001          | Draws each initial condition as a chip naming its field, operator and value                                                                                                                                                                            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-002          | Narrows a bound grid on first render                                                                                                                                                                                                                   | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-003          | Widens the grid again when a condition is removed                                                                                                                                                                                                      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-004          | Offers only the declared fields, and the operators of each field's kind                                                                                                                                                                                | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-005          | Narrows further when the reader adds a second condition                                                                                                                                                                                                | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-006          | Publishes an `or` combinator as a union, not an intersection                                                                                                                                                                                           | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-007          | Drives every subscriber on its channel, over different tables                                                                                                                                                                                          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-008          | Refuses at boot a condition over a field the bar does not offer                                                                                                                                                                                        | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-009          | Publishes its opening conditions in the served HTML, before any script runs                                                                                                                                                                            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-REGRESSION   | Rollup consolidating the eight criteria into one workflow: one bar filters a page of components                                                                                                                                                        | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-REGRESSION-2 | Rollup: the served document already carries the publisher                                                                                                                                                                                              | ⏳     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-010          | Names its type on its own host, like every other rendered component                                                                                                                                                                                    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-REGRESSION-3 | Rollup: the bar is found by its type                                                                                                                                                                                                                   | [ ]    |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-011          | A `kanban` on the bar's channel shows only the cards the conditions keep                                                                                                                                                                               | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-012          | A `timeline` on the bar's channel draws only the bars the conditions keep                                                                                                                                                                              | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-REGRESSION-4 | One bar narrows the grid, the board and the plan beside it                                                                                                                                                                                             | [ ]    |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-013          | Draws each condition as a faceted filter of shadcn/ui's data-table toolbar: the field's label, a separator, its operator and value in a secondary badge, and a ghost icon button that removes it                                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-014          | Draws the add control as an outline small button with a plus glyph, and opens the condition builder in a popover surface                                                                                                                               | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-015          | Escape closes the condition builder and hands focus back to the add control                                                                                                                                                                            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-021          | `fieldsFrom: { table }` offers the declared fields of one table, in declaration order, each with the operators of the kind its type implies                                                                                                            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-022          | `fieldsFrom` leaves out a field its reader may not read, and that field's name never reaches the page                                                                                                                                                  | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-023          | A bar declaring both `fields` and `fieldsFrom`, or neither, is refused at boot                                                                                                                                                                         | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-024          | A text field offers `starts with`, which keeps the records whose value begins with the text, ignoring case                                                                                                                                             | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-025          | A number field offers `between`, two inputs named From and To, keeping the values from one to the other, both included                                                                                                                                 | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-026          | With `publishes.url: true` the bar mirrors its conditions in the address, and a reload opens with the same chips and the same narrowing                                                                                                                | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-027          | `fieldsFrom` offers a many-to-one link with `is any of` over the related records by name, never by id, and applying it narrows the grid to that record's rows                                                                                          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-028          | A date field offers `is within` the last 7 days, the last 30 days or the next 7 days, counted from now, and applying a window narrows the grid to the rows inside it                                                                                   | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-029          | Choosing Online lists only the people connected right now, and Offline only the others                                                                                                                                                                 | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-030          | With Online chosen, a member who connects joins the list and leaves it again when she closes the app                                                                                                                                                   | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-031          | A viewer whose role may not see presence is offered no Online choice and is told no one is online, while an anonymous visitor is refused                                                                                                               | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-032          | Asked who is online, the directory answers every online person up to its limit, including one who sorts past its first page                                                                                                                            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-033          | Asked who is not online, the directory answers up to its limit of them, never fewer while more exist, even when an online person sorts first                                                                                                           | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-034          | A `list` drawing each record through its `children` row template, on the bar's channel, shows only the records the conditions keep                                                                                                                     | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-035          | Lifting a chip widens that list in place, and a count of the records shown on the same channel follows, without the page navigating                                                                                                                    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-036          | A bar opening on `$today` narrows the row-template list to the days it names, when the page is served and after a chip is lifted; the address may name the same relative tokens, and any other `$` value in it is still refused                        | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-037          | A condition from the address whose value the column cannot hold, a word compared with a number or `contains` on a number, leaves the row-template list empty and the page answering with no database error, while a well-typed condition still narrows | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-038          | The Add filter popover stays inside a 320 and a 390 pixel wide screen, wherever its button sits in a toolbar                                                                                                                                           | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-039          | On an app declaring no design, the Add filter button is drawn 32px high, the height of the other controls of a data-table toolbar, at 1280 and at 390 wide                                                                                             | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-040          | A condition on `$today` read from the page address names the instance's day: in Paris at 00:30 the list follows the 25th, and a `lessThan $today` condition already holds the 24th                                                                     | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-REGRESSION-5 | An orders clerk filters from fields the bar derives, by the first letters of a name and a range of amounts, and finds the same filter after a reload                                                                                                   | [ ]    |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-041          | The add control opens one row per condition, a group named Condition 1 holding a Field select, an Operator select and a value control; a complete row narrows the list at once, and a typed value applies on Enter, not while it is typed              | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-042          | The value control follows the field: a choice field offers is, is not and is any of with a select of its options and nothing typed, a date field a date picker, a number field a number box                                                            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-043          | With two rows, removing the first narrows the list by the second alone, and Add a condition puts an empty row under the last, which narrows nothing until it is complete                                                                               | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-044          | From the second row the reader chooses and or or for the whole set, and or widens the list to the records either condition keeps                                                                                                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-045          | The rows are operable from the keyboard alone, focus starts on the first Field select and returns to Add filter on Escape, and a status line announces how many conditions apply after each change                                                     | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-046          | A bar holds at most 20 conditions: Add a condition is disabled once the twentieth row is drawn                                                                                                                                                         | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-047          | A signed-in reader who comes back to the page finds her conditions applied, already in the page as it is served                                                                                                                                        | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-048          | A second signed-in reader opens the page on her own conditions, never on the first reader's                                                                                                                                                            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-049          | Nothing is kept for a signed-out visitor: after the reader signs out, the page opens unfiltered, with her values neither in the served page nor in the browser's storage                                                                               | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-050          | A page opened on an address carrying conditions opens on them over the reader's remembered ones, and following that link does not replace what she has remembered                                                                                      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-051          | A reader who removes every condition, even one the bar opens with, finds the list unfiltered when she comes back                                                                                                                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-052          | Reset filters brings back the conditions the bar opens with and forgets the reader's own, on this visit and the next                                                                                                                                   | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-053          | A remembered condition on a field the reader may no longer read, or the bar no longer offers, is dropped without an error and its field's name is not in the page, while her other conditions still apply                                              | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-054          | A change made on a page drawn for one signed-in reader is never kept for another reader who has signed in since on the same browser: the second reader opens the page on her own conditions                                                            | ✅     |

### The bar replaces the grid's own filter builder (`-021` … `-026`)

A grid's toolbar is deprecated: its filter builder, search box and facets move onto the page and reach the grid through the channel. So the bar takes over three things only the builder had.

- **`fieldsFrom: { table }`** offers one table's declared fields, in declaration order, instead of writing them out — the bar's counterpart of a grid's `columnsFrom`. Each field's kind comes from its type (text, number, date, or a choice offering its declared options), and a field the reader may not read is not offered: neither the menu nor the served page carries its name (`-021`, `-022`). `fields` stays for a channel whose subscribers read different tables. Exactly one of the two is declared (`-023`).
- **`starts with` and `between`**, the two operators of the grid's own builder. `starts with` keeps a text that begins with the value, ignoring case (`-024`); `between` draws two inputs, From and To, and keeps the values from one to the other with both ends included (`-025`). The records API's filter answers both.
- **The address.** `publishes.url: true` mirrors the bar's expression as `?<channel>.filter=` and restores the chips and the narrowing on load (`-026`). Nothing is stored anywhere else.

### On the shadcn/ui anatomy (`-013` … `-015`)

The bar is drawn as the toolbar shadcn/ui's data-table example puts above a table. Each applied condition is a faceted filter, `filter-bar-condition` beside `data-filter-chip`: the field's label, a vertical `separator`, the operator and value in a `badge` of the secondary variant, and a ghost icon `button` with a cross glyph, named "Remove <field> filter", that lifts it (`-013`). The add control is an outline small `button` with a dashed rule and a plus-in-a-circle glyph, still named "Add filter"; it opens the condition builder in a `popover-content` surface rendered inside the bar, so the field and operator options keep their `data-filter-field-option` / `data-filter-operator-option` markers and their `aria-pressed` state (`-014`). Escape closes the builder and focus returns to the add control (`-015`).

Three parts of shadcn/ui's toolbar are not drawn: a search box (the bar has no search key), a Reset control (the rows panel carries « Reset filters », `-052`) and a read-only condition (every condition the bar draws can be lifted).

### Every subscriber follows the bar (`-011`, `-012`)

The component's fragment promises the bar's conditions "to every data component listening on the same channel", and every data component's `dataSource` accepts `bindTo` with `sharedFilter`. Every data island reads the subscription hook the grid uses (`use-shared-filter.ts`), merging the published conditions into the filter it sends the records API, and the row-template `list`, which has no island, follows through the server (`-034`, `-035`).

**The bar narrows a subscriber; it never widens one.** A subscriber that declares its own `dataSource.filter` keeps it: what it sends the records API is its own filter AND the bar's conditions, combined by `and`, never the bar's in place of its own. Every subscriber combines, the grid included, and a `field:value` shorthand on the bar narrows the same way.

### A list drawn through its row template follows the bar (`-034`, `-035`)

A `list` takes one of two shapes, and both follow the bar. With `listDisplay.itemTemplate` it is the list island, which reads the channel through `use-lazy-shared-filter.ts` like the board and the plan. With a `children` row template, the shape a catalogue of cards takes because each item may be any component tree, the server expands the rows into the page, and the page swaps them when the channel changes.

`-034` asserts that the row-template list shows only the records the conditions keep, beside an item-template list that does the same as its control. `-035` lifts the chip and asserts the list widens in place, the page never navigates, and a `kpi` counting the records on the same channel follows. The count is not a new key on `list`: a `kpi` with `kpiAggregate: { function: count }` already subscribes, so the page composes the count from the pieces it has. No new client primitive and no new island: the row template stays drawn by the server, whose renderer owns `$record` substitution and every per-row gate, and the page swaps the list's rows in place when the channel changes. The re-read of a server-drawn region that a fetch action's `onSuccess.refetch` already performs is the piece reused: when the channel changes, the core runtime renders the page again under an address carrying the channel's conditions (`?<channel>.<param>=`, the address the bar mirrors itself in) and swaps the list's region, while the reader's own address stays as it is. The server reads those conditions, else the bar's opening ones, when it expands the rows, keeping only the conditions on a field the table declares and the reader may read. A union across two fields (`or` over different fields) cannot be said as conditions that all hold, so such a set leaves a row-template list unnarrowed; an `or` over one field's values reads as `in`.

### Relative dates and values the column cannot hold (`-036`, `-037`)

The conditions a row-template list reads come from the page address, so they are untrusted. The list resolves the relative-date tokens the records API resolves in its `filter` parameter, to the same day or instant, through the same resolver (**Relative Dates**), when the page is served and when the channel changes. Every other `$` value (`$currentUser.name`, `$record.x`) is refused and never resolved (`-036`).

A condition whose value the column cannot hold matches no record. The page answers, the list shows its empty state, consistent with the bar showing the condition as active, and no database text reaches the document. A well-typed condition narrows as before (`-037`). The check is made against the field's declared type before the query, so the answer is the same on SQLite. The records API's own answer to the same mistake is a `400` (`API-TABLES-RECORDS-LIST-087`), because a script needs to be told; a page reader gets the empty list the active chip describes.

### Found by its type (`-010`)

Every rendered component carries `data-component-type="<its type>"`: the renderer stamps it on the element props of every node, and the island hosts of `kanban`, `calendar`, `chart` and the other data types forward it onto the element they write. The bar names its type on its own host in the same way. The criterion reads the served HTML and the mounted page: exactly one element names the type, and it is the bar's own host. The other island hosts are held by the island host contract (`../island-host-contract.md`).

### Online and Offline, from presence (`-029` … `-033`)

A people directory's "Online" choice lists only the people connected right now. The bar's `online` key draws an Online / Offline choice and publishes `{ field: online, operator: eq, value }` beside its other conditions. Its subscriber is the user directory (`/api/users/directory`), whose rows carry the `online` fact app-wide presence keeps (`auth.presence`); polled, the list follows people as they connect and leave.

```yaml
- type: filter-bar
  publishes: { bindTo: people }
  online: { onlineLabel: Online, offlineLabel: Offline }
- type: table
  dataSource:
    system:
      endpoint: /api/users/directory
      rowsKey: users
      bindTo: people
      sharedFilter: {}
      refreshMode: poll
      pollIntervalMs: 5000
  columns: [{ field: name, label: Name }]
```

Presence is shown only to the roles `auth.presence.visibleTo` names. For any other reader the choice is not drawn, and the directory answers a condition on `online` with no one rather than the true set, so the filter reveals nothing about who is connected. An anonymous visitor is refused by the directory itself. With `online`, `fields` and `fieldsFrom` may both be left out.

The directory applies the condition on `online` before its `limit`, not after it: asked who is online, it answers every online person up to `limit`, wherever she sorts among everyone, and asked who is not, it answers up to `limit` people who are not, never fewer while more exist (`-032`, `-033`). Paging beyond `limit` is not offered.

### Conditions built as rows (`-041` … `-046`)

Decision: DEC-1826.

The add control opens the builder readers know from Airtable and Notion, on every bar, with no key: the panel lists every applied condition as a row, plus one empty row when none applies.

| Part         | Anatomy                                                                                                                   | Name                                                                        |
| ------------ | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| A row        | `[data-filter-row]`, `role="group"`                                                                                       | « Condition N »                                                             |
| Field        | native `<select data-filter-field-select>`, one `<option data-filter-field-option="<name>">` per offered field            | « Field »                                                                   |
| Operator     | native `<select data-filter-operator-select>`, one `<option data-filter-operator-option="<op>">` per operator of the kind | « Operator »                                                                |
| Value        | `[data-filter-value-input]`: a select of the options, `type="date"`, `type="number"` or a text box                        | « {field} value »; From / To for `between`                                  |
| Remove       | ghost icon button                                                                                                         | « Remove condition »                                                        |
| « and / or » | `<select data-filter-combinator>` on the second row only; later rows read the chosen word                                 | « Combine conditions »                                                      |
| Add a row    | outline button under the last row, disabled at 20 rows                                                                    | « Add a condition »                                                         |
| Reset        | button in the panel's footer, shown when the bar holds conditions it did not open with                                    | « Reset filters »                                                           |
| Status       | `role="status"`, polite                                                                                                   | « 1 condition applied », « 2 conditions applied », « No condition applied » |

A complete row applies at once; a typed value applies on Enter or when the reader leaves the box, never per keystroke; an incomplete row narrows nothing. The chips stay on the bar as the summary of what applies. The options keep their `data-filter-field-option` / `data-filter-operator-option` markers. Built-in words (`filterBar.*`, English and French): `condition` « Condition {n} » / « Condition {n} », `field` « Field » / « Champ », `operator` « Operator » / « Opérateur », `removeCondition` « Remove condition » / « Retirer la condition », `combine` « Combine conditions » / « Combiner les conditions », `and` « and » / « et », `or` « or » / « ou », `addCondition` « Add a condition » / « Ajouter une condition », `reset` « Reset filters » / « Réinitialiser les filtres », `applied.none` « No condition applied » / « Aucune condition appliquée », `applied.one` « 1 condition applied » / « 1 condition appliquée », `applied.other` « {count} conditions applied » / « {count} conditions appliquées ». `filterBar.apply` is accepted and draws nothing.

Who follows the rows: every subscriber of the channel, unchanged, since the rows publish the same expression. Out of scope: the grid's own (deprecated) toolbar builder, a table view's declared `filters`, groups of conditions, named saved views.

### The reader's conditions are remembered (`-047` … `-054`)

Decision: DEC-1828. No key declares it: keeping a reader's conditions is engine behaviour on every bar (ADR-069), and a key to switch it off would switch off a reader's affordance.

- **Who.** A signed-in reader, for her account alone (`-047`, `-048`). Nothing for a signed-out visitor, and nothing in the browser's storage for anyone: a shared device keeps no one's values (`-049`). Kept in her view state (`US-PAGES-DATA-COMPONENTS-VIEW-STATE`, the store that keeps a grid's arrangement), under the key `<page path>#<bar id>` (the bar's `id`, else `filter-bar:<channel>`), as `{ filter: { combinator, conditions } }`: at most 20 conditions, each value at most 500 characters. Each change is saved at once (a row completed, a value committed, a chip removed, « and / or » picked); a save already sent survives a reload or leaving the page.
- **For whom.** A change is saved only for the account the page was drawn for: a page left open from a previous reader writes nothing into the next reader's account, whatever is changed on it (`-054`).
- **Which set opens.** The page address when it carries the bar's conditions, else her memory, else the bar's declared `conditions`. Opening a link writes nothing, so it never replaces her memory (`-050`). An emptied set is remembered as empty (`-051`).
- **Drawn by the server.** The served page carries the remembered chips and expression, and every subscriber's first answer is narrowed: no request after load to learn the memory, no document load. A page drawn from a reader's memory is hers: anything kept for later is keyed by her account.
- **Reset.** « Reset filters » brings back the declared opening conditions and forgets her memory (`-052`).
- **A field she can no longer use.** A remembered or address condition naming a field the bar no longer offers her, removed from the config or one she may not read, or an operator its kind no longer offers, is dropped before the page is drawn, without an error and without the field's name in the page; the two causes look the same (`-053`).
- **How long.** Until she changes or resets it (Reset filters forgets the key), or her account is erased: the view state's export carries it and its erasure hard-deletes it.
- **A paged list.** A change to the applied set returns the channel's lists to their first window; the window in the address is never remembered.
- **The rows load when opened.** The rows panel's code is fetched when the reader opens « Add filter » (warmed when she points at it or focuses it); a bar nobody opens costs no rows code.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/filter-bar.ts`
  — including `FilterFieldKindSchema`, the four categories
- **Channel**: `src/domain/models/app/pages/components/data-source.ts` — `bindTo`
  - `sharedFilter`, and `FilterOperatorSchema`, the server's eight operators (`starts with` and `between` are added with `-024`, `-025`)
- **Operator categories**: `src/presentation/design/filter-expression.ts`
  — `kindOf` and `operatorsFor`, the four kinds and the operators each offers
- **Cross-key refusal**: `src/domain/models/app/pages/components/component-types/component-xor-rules.ts`
  — a condition over an unoffered field
- **Island**: `data-island="filter-bar"` — parts `data-filter-chip`,
  `data-filter-field-option`, `data-filter-operator-option`,
  `data-filter-value-input`
- **Related**: [`table`](../data-gaps.md), [`kpi`](../data-gaps.md),
  [`select`](../form-controls-gaps.md) (the other publisher on the channel)
