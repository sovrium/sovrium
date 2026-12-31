# Page System Record (Server-Side)

> **Feature Area**: Pages - Data Components
> **E2E Specs**: `specs/pages/data-components/page-system-record-ssr.spec.ts`
> **Schema**: `src/domain/models/app/pages/page.ts` (`dataSource` → the `{ system }` arm of `PageDataSourceBinding`)

---

## Overview

A page can bind itself to ONE record and expose it to its components as `$record.*`. There are two bindings, and both resolve the record before the response is sent.

The DB binding (`{ table, mode: 'single', param }`) is resolved by `resolvePageParentRecord` before component filters run, and `applyPageLevelRecordBinding` substitutes its values into the components. The record is in the HTML the server sends.

The system binding (`{ system }`) does the same from a detail endpoint: the server reads the record on the render path and substitutes it, so the document's own heading names the record.

---

## US-PAGES-DATA-COMPONENTS-PAGE-SYSTEM-RECORD-SSR: Page system record, server-side

**As a** developer,
**I want to** a page bound to a system detail endpoint to have its record before the response is sent,
**so that** the page can be NAMED by that record instead of by a token.

### Configuration

```yaml
pages:
  - id: link-detail
    path: /links/:slug
    dataSource:
      system:
        endpoint: /api/admin/links/:slug
        param: slug
        recordKey: link
    components:
      - { type: text, element: h1, content: '$record.title' }
```

### No new key

The shape above **means** the same thing as the DB arm beside it: one record, resolved before render, substituted into the page.

### Where the record is read

A reader calls our own API **on the render path**, borrowing the caller's identity headers, threaded into BOTH render funnels — the operator page route and the mounted-app route. `page.redirectToFirst` and the system option source use the same one.

The single-record read is that same reader against `recordKey` instead of `rowsKey`, with the bound route param injected into the endpoint's `:param` slot exactly as `buildDetailEndpointUrl` does on the client.

### Identity: borrow the caller's, and add no second fetcher

The read runs on the render path, so it forwards the **request's own** credentials. A record the visitor may not see never reaches a page rendered for them.

It reuses the existing seam rather than opening a second one, so the borrowed-header list is one copy.

### An unreadable record is the page's own 404

`resolvePageParentRecord` answers `not-found` when the row is missing, and the caller 404s the page. The system arm takes the same answer for a wider set of causes: the endpoint refused this caller, the endpoint answered nothing, the slug names no record. All three collapse to 404 rather than 403, per the anti-enumeration rule (S1), and rather than to a 200 whose whole body is tokens.

A read that FAILS is told apart from these (`-028` to `-032`, DEC-1651):

- **the read failed** (the endpoint answered 5xx, the read ran past its deadline, the connection failed or was cut): the page answers **503** with `Cache-Control: no-store`, its sidebar and its other chrome, its meta title, and in place of its content an alert saying its data could not be loaded, with a Retry link to the same address. Its content-only answer, for an in-page navigation, is a 503 too, and the navigation then loads the page in full;
- **there is no record for this caller** (the endpoint answered 404, or refused her, or answered without the record): the page's own 404, the same for each, so a refusal reads exactly as an absence (S1). An empty answer is never a 503: only a failed read is;
- **a section's own read fails** on a page whose record was read: the page answers 200 and that section alone says it could not load, with Retry, instead of drawing itself empty.

A failure is never a reason to show a record-less page, and an operator gains nothing by choosing a 404 for an outage, so there is no key for it.

### "Our own API" is the listener, not the request's URL

The read goes to this server, and "this server" is the socket the process is listening on, not the URL the request arrived under. Behind a reverse proxy the two differ: the request's URL names the PUBLIC origin.

The caller's identity headers are borrowed unchanged; only the address is the listener's. `APP-PAGES-SYSTEM-RECORD-SSR-006` reproduces the proxy by sending the request to the listener with a `Host` under `.invalid`, which can never resolve.

### Arriving from another site reads the page as the visitor's own (`-033` to `-035`)

On a public deployment the cross-site request guard refuses a cookie-carrying call to a webhook that another site sent, because a call to a webhook starts a run. The page's own read of its record is not such a call.

The page itself is what the visitor asked for. A top-level navigation of the visitor's own browser to a page (the browser says `Sec-Fetch-Mode: navigate`, `Sec-Fetch-Dest: document`), from another site or from the address bar, runs the page's read as the page, and the page answers with her own record. What is refused:

- a call to the webhook itself from another site, with or without the session cookie (403, no run);
- a cross-site request for the page that is not a top-level navigation, such as another site's script fetching it with the visitor's cookie or another site framing it: the page's read is not run, and the page answers its 404;
- the batched read route, which is judged as a write at the head of the chain.
- a cross-site navigation the browser marks as a speculative load, made before the visitor follows anything (`Sec-Purpose` naming `prefetch` or `prerender`, or the older `Purpose: prefetch`): the page's read is not run, and the page answers its 404. The browser opens the page again when she follows the link, and that opening is served. A speculative load from the app's own pages is served.

A visitor with no session is sent to the sign-in page.

### The client-side fallback

A render with no fetcher — a static build, say — uses the client-side marker, the literal tokens and the enhancement on mount.

### What stays out of scope

`page.meta` is **not** substituted, so the document's `<title>` does not name the record. The DB arm does not substitute into meta either, and the `$param` rule excludes `page.meta` by design. Widening both arms together is its own story.

### A page bound to one record may `repeat` over its arrays (DEC-167)

The record a page binds is on the server before the first byte is sent, and it often carries arrays
— a run's steps, a trip's legs, and under each of those a second array. `container.repeat`
(`US-PAGES-OVERLAYS-009`) works there as it does in a record-bound drawer's `children`: on a page
bound by `{ system }` or by `{ table, mode: 'single' }`.

```yaml
pages:
  - path: /trips/:id
    dataSource: { table: trips, mode: single, param: id }
    components:
      - { type: text, element: h1, content: '$record.name' }
      - type: container
        element: section
        props: { aria-label: Legs }
        repeat: { record: legs, as: leg }
        children:
          - type: container
            element: article
            children:
              - { type: text, element: h2, content: '$leg.from → $leg.to' }
              - type: container
                repeat: { record: stops, as: stop }
                children:
                  - { type: text, element: h3, content: '$stop.city' }
```

**Expanded on the server, in the binding pass.** The copies are in the first response, exactly like
the page's other `$record.` values, and with the same guarantee: a value is text, never re-parsed as
markup. The scope rules, the five `as` refusals and the coercion are those of a drawer's `repeat`. A
`repeat` inside a component that carries its own `dataSource` row template is refused, because there
`$record.` is the row, not the page's record.

**One place an object prints: a `code` node whose whole content is one token.** A run's step carries
its `input` and `output` as objects, and an object-valued token stays its own literal. On a page the
one component whose job is to show a value verbatim prints it: when a `code` component's entire
`content` is exactly one scoped token (`$step.input`, `$record.payload`) and the value is an object
or an array, it prints as JSON indented by two spaces. Everywhere else the literal-token rule
stands:

- a string value holding markup prints as that string, escaped — never as markup;
- a token mixed with other text in a `code` node stays literal when the value is
  an object;
- a lone object token in a `text` node stays literal.

**A backslash prints a token as written.** A page bound to a record may need to
show the text `$record.` itself — a page documenting how a card is configured,
say. Unescaped, that text is a token, and a token naming no key of the record
prints as nothing. A backslash directly before the token keeps it:
`\$record.photo` prints `$record.photo`, and the backslash is not shown. It
works for every scope (`\$leg.from`), in any text a record fills, on both
bindings, and beside unescaped tokens that are still filled. In YAML, write it
in a plain or single-quoted string (`'\$record.photo'`); in a double-quoted
string or a TypeScript string, the backslash itself is escaped
(`"\\$record.photo"`).

### The run page reads its record to the depth it is drawn (DEC-804)

A run page — the console's, or any app's page bound to `/api/admin/automations/runs/:id` — uses four more rules, each also true of any page bound to one record.

**A token may name a path into a nested object.** `$record.address.city`, `$parcel.carrier.name` and `$record.failedStep.label` walk a dotted path into a nested plain object, at every site a token resolves: text, props, and a fallback chain (`$record.address.region|$record.address.city`). The rules:

- a scalar head prints itself and leaves the rest as text, so `Invoice: $record.reference.pdf` reads `Invoice: INV-204.pdf`;
- a missing nested key prints nothing, as a missing field does;
- a nested value that is itself an object stays its own literal, and prints as JSON only in a `code` node whose whole content is that one token;
- `.raw` as the last segment keeps meaning the stored value, so a nested key called `raw` is not reachable by a token.

**A description list inside a repeat reads the element.** Inside a copy, an item's `term` and `detail` resolve `$<as>.` and `$record.` as text, its `action.href` as the stored value, and an item whose `detail` is one lone token with a `format` formats the element's stored value — `detail: '$step.durationMs', format: duration` reads `2 min 18 s`, as the grid cell beside it does.

**A component may be gated on its element — `visibility.item`.** `visibility.record` is refused on and under a `repeat`: a copy has the page's record and its element in reach, and the gate would mean the wrong one. `visibility.item` takes the same predicate (`field` plus the shared operators) and tests the element of the nearest enclosing repeat:

```yaml
components:
  - type: container
    element: section
    repeat:
      record: steps
      as: step
    children:
      - type: collapsible
        triggerLabel: Data in and out
        defaultOpen: true
        visibility:
          item:
            field: status.raw
            eq: failed
      - type: collapsible
        triggerLabel: Data in and out
        visibility:
          item:
            field: status.raw
            neq: failed
```

It is evaluated on the server while a page bound to one record expands its repeats, and a copy whose element fails it has the component left out of its HTML. It is refused at boot outside any repeat, where there is no element, and inside a record-bound drawer, whose copies are built in the browser where no gate runs.

**A run's status keeps the engine's value under `status.raw`.** A page bound to a runs endpoint reads each run's `status`, and each step's, in the reader's language (`completed` reads `Success` in English). The engine's own value stays on the run and on each step under `status.raw`, the key `.raw` already names: `$record.status.raw` and `$step.status.raw` print `completed`, and a gate on `field: status.raw` matches it in every language. A gate on `field: status` keeps reading the word the page prints.

**The failed step is counted from 1.** The admin run detail names the step a failed run stopped on as `failedStep: { index, number, label }`, where `number` counts the run's top-level steps from 1, so `Step $record.failedStep.number failed · $record.failedStep.label` reads `Step 2 failed · Upload to accounting` with no arithmetic on the page.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                                                                                                                                                                                                            | Status |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-SYSTEM-RECORD-SSR-001 | The record's values are in the first response, and the tokens are not                                                                                                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-002 | A route param naming no record is the page's own 404                                                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-003 | The read borrows the caller's identity: an anonymous visitor gets 404                                                                                                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-004 | The resolved page does not fetch its own record a second time                                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-005 | A record-bound render is never shareable, while an unbound one is                                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-006 | Behind a reverse proxy whose public `Host` does not reach the listener, the record still resolves: the server reads its own API on its own listener, as the caller                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-007 | A `repeat` under a page bound by `{ table, mode: 'single' }` is expanded on the server: one copy per element in the first response, zero copies for an empty array, and no `$record.` token left in the HTML                                                                                                                                                                         | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-008 | Under a page bound by `{ system }`, a named repeat nests a second one: each leg draws its own stops in the first response, the outer name resolves inside the inner copy, and `$record.` keeps naming the page's record                                                                                                                                                              | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-009 | A `code` node whose whole content is one token prints an object value as two-space-indented JSON text; a markup-bearing string prints escaped, as text; a token mixed with other text, and a lone object token in a `text` node, stay literal                                                                                                                                        | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-010 | A `repeat` inside a component carrying its own `dataSource` row template on the page is still refused at boot, while the same `repeat` directly under the bound page boots                                                                                                                                                                                                           | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-011 | A backslash directly before a record token (`\$record.photo`, `\$leg.from`) prints the token as written, without the backslash, in `code` and `text` nodes, on both bindings                                                                                                                                                                                                         | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-012 | A `repeat` over a `json` column draws one copy per element whichever writer stored the array: the records API, or an automation step whose template (`'{{json …}}'`) resolved to the array's JSON text                                                                                                                                                                               | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-013 | Inside a `repeat` on a page bound to one record, a copy resolves its tokens in an `item`'s `title` and `description`, a link's `href` and an image's `src` and `alt`. Each value is printed as text, never markup, and `$record.` still names the page's record inside a named copy                                                                                                  | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-014 | On a page bound to one record a dotted token (`$record.address.city`) reads a nested object in text, in a fallback chain and in an `href`, in the first response; a scalar head prints itself and leaves the rest as text, a missing nested key prints nothing, and a nested object stays literal except in a `code` node whose whole content is that token, where it prints as JSON | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-015 | Inside a `repeat` a dotted token (`$parcel.carrier.name`) reads a nested object of the element in the first response, and a nested key one element lacks prints nothing on that copy only                                                                                                                                                                                            | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-016 | Inside a `repeat` a `description-list` resolves the element in each item's `term`, `detail` and `action.href`, and a `detail` that is one lone token with a `format` formats the element's stored value (`138000` with `duration` reads `2 min 18 s`)                                                                                                                                | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-017 | `visibility.item` draws a component only in the copies of a `repeat` whose element satisfies the predicate; every other copy leaves it out of its HTML                                                                                                                                                                                                                               | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-018 | `visibility.item` is refused at boot outside any `repeat` and inside a record-bound drawer, `visibility.record` stays refused under a `repeat`, and `visibility.item` under a `repeat` on a page bound to one record boots                                                                                                                                                           | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-021 | A `repeat` over a `json` column holding an empty array, an object or a string draws zero copies and leaves no template token in the document                                                                                                                                                                                                                                         | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-022 | On SQLite, the default database, a `json` array written through the records API repeats on a page bound to one record, one copy per element in the first response, and a lone-token `code` node prints it as indented JSON, as on PostgreSQL                                                                                                                                         | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-023 | On SQLite, the default database, a `multi-select` and an `array` column written through the records API print on a page bound to one record exactly as on PostgreSQL: as a list in a text node, as indented JSON in a lone-token `code` node, never as the JSON text the column is stored as                                                                                         | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-019 | A page bound to a run prints the reader's word under `status` and the engine's value under `status.raw`, for the run and for each step, and a `visibility.record` gate on `status.raw` matches the engine's value                                                                                                                                                                    | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-020 | The page of a run that failed on its second step titles it `Step 2 failed · Upload to accounting` from `failedStep`, prints each step's duration as a duration, and opens the failed step's details alone                                                                                                                                                                            | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-024 | A `repeat` directly on a `collection` page draws one copy per element of the page's record on the server, on PostgreSQL and on SQLite: the copies are in the first response, `$<as>.<key>` reads the element, `$record.<key>` keeps reading the page's record, and no token is left in the HTML                                                                                      | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-025 | A `repeat` on a container bound with `{ table, mode: single, filter }` iterates that container's own record, on a page bound to no record and on a page bound to another record alike, on PostgreSQL and on SQLite                                                                                                                                                                   | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-026 | A `repeat` inside a `dataSource` row template stays refused at boot on a `collection` page, and on a single-mode container that sits in a list's row template, the refusal naming the row template; the same `repeat` directly under the `collection` page, and on a single-mode container directly on a page, boots                                                                 | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-027 | `visibility.item` under a `repeat` on a `collection` page and under a single-mode container keeps a component only in the copies whose element matches, decided on the server, and leaves it out of the HTML of every other copy                                                                                                                                                     | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-028 | A page whose record read answers a server error answers 503, never stored, with its sidebar, its meta title and an alert offering Retry to the same address, instead of its 404                                                                                                                                                                                                      | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-029 | A page whose record read outlasts its deadline answers the same 503 page, with Retry                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-030 | A record the read refuses a visitor, a record that does not exist and an empty answer all answer the same 404, which tells the visitor nothing of which it was                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-031 | The content-only answer of a page whose record read fails is a 503 too, and following a link to that page draws the full failure page                                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-032 | When the page record is read but one section's server-drawn read fails, the page answers 200 and that section alone says it could not load, with Retry, instead of drawing itself empty                                                                                                                                                                                              | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-033 | On a public deployment, a signed-in admin who opens a page bound to a session webhook by following a link on another site gets the page with her own record, as she does from the app, whether or not her browser sent the strict session mark; the webhook called by that other site stays refused and starts no run, and a visitor with no session is sent to the sign-in page     | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-034 | On a public deployment, a cross-site request for a page bound to a session webhook that is not a top-level navigation (another site's script fetching it, another site framing it) never runs the page's read: it answers the page's 404 and starts no run                                                                                                                           | ✅     |
| APP-PAGES-SYSTEM-RECORD-SSR-035 | On a public deployment, a cross-site navigation to a page bound to a session webhook that the browser marks as a speculative load (a prefetch or a prerender) never runs the page's read: it answers the page's 404 and starts no run, while the same load from the app's own pages is served                                                                                        | ✅     |

**A `repeat` iterates wherever the server holds one record (`-024` to `-027`).** Three bindings are "a page bound to one record": a page `dataSource` in single mode, a `collection` page, and a component bound in single mode. `repeat` honours all three, with the same contract: one copy per element in the first response, `visibility.item` judged on the server, and a `repeat` inside a `dataSource` row template refused, since there `$record.` is the row. A single-mode container may carry its `repeat` on itself, beside its `dataSource`: one record read, then iterated, is not two row sources.

**A `json` column repeats whichever writer stored it (`-012`, DEC-466).** An automation that keeps a monitor's last checks writes them with `data: { recent: '{{json …}}' }`, whose result is text holding JSON. A `json` column's value reaches the page's components as the structure it holds, whoever wrote it.

### Implementation Notes

- **`-003`**: the endpoint is read with the visitor's own authority, never the server's.
- **`-005`**: `classifyRenderablePath` reaches `'dynamic'` through both the page-level `dataSource` signal and the `:param` path signal, and a session render is `private` regardless.

### Implementation References

- **Renderer**: `src/presentation/render/resolve/page-system-record-binding.ts` → `applyPageLevelRecordBinding`
- **Sibling**: `src/presentation/render/resolve/page-parent-resolver.ts` → `resolvePageParentRecord`
- **Endpoint reader**: `src/presentation/api/runtime/page-endpoint-readers.ts` → `fetchSystemRows` / `fetchSystemRecord` (built by `pageEndpointReadersOf`)
- **Client fallback**: `src/presentation/islands/page-record-system-island.tsx`
- **`repeat` on the page (DEC-167)**: `ContainerRepeatSchema` in `src/domain/models/app/pages/components/component-types/layout/container.ts`; the position rule in `src/domain/models/app/pages/component-rule-validation.ts` → `repeatPlacementViolations`; the expansion joins the binding pass in `page-system-record-binding.ts`
- **Nested paths, item gate, `status.raw`, `failedStep.number` (DEC-804)**: the token grammar in `src/domain/models/app/pages/substitute-record-vars.ts`; the copy resolution in `src/presentation/render/resolve/record-repeat-expansion.ts`; `visibility.item` in `src/domain/models/app/pages/components/visibility.ts` and its position rule in `component-rule-validation.ts`; the run status vocabulary in `src/domain/models/app/pages/automation-run-status-language.ts`; `failedStep` in `src/domain/models/api/admin/automations/runs-list.ts`
- **The escape (DEC-241)**: `src/domain/models/app/pages/substitute-record-vars.ts` — the one substitutor, so every surface that reads `$record.` honours it
- **Wider positions (`-024` to `-027`)**: the position rule and the `repeat`-beside-`dataSource` exception in `component-rule-validation.ts` and `src/domain/models/app/pages/components/component-types/component-xor-rules.ts`; the expansion on a `collection` page in `src/presentation/render/resolve/page-collection-resolver.ts`, and under a single-mode binding in `src/presentation/render/resolve/data-source-modes.ts`
- **E2E Spec**: `specs/pages/data-components/page-system-record-ssr.spec.ts`

### Regression Test

| Spec ID                                    | Workflow                                                                                                                                             | Status |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-SYSTEM-RECORD-SSR-REGRESSION`   | A deep-dive is named by its record, 404s without one, and shows it to nobody else                                                                    | `[ ]`  |
| `APP-PAGES-SYSTEM-RECORD-SSR-REGRESSION-2` | A trip page draws its legs and each leg's stops on the server, and prints an object as JSON only where a `code` node asks for one (split regression) | `[x]`  |
| `APP-PAGES-SYSTEM-RECORD-SSR-REGRESSION-3` | A page that documents record tokens prints them as written where they are escaped (split regression)                                                 | `[ ]`  |
| `APP-PAGES-SYSTEM-RECORD-SSR-REGRESSION-4` | An operator reads the last checks of a monitor, kept up to date by an automation (regression, folded into `APP-PAGES-SYSTEM-RECORD-SSR-REGRESSION`)  | `[x]`  |

---

## Coverage Summary

| User Story                                      | Title                           | Spec Count             | Status   |
| ----------------------------------------------- | ------------------------------- | ---------------------- | -------- |
| US-PAGES-DATA-COMPONENTS-PAGE-SYSTEM-RECORD-SSR | Page system record, server-side | 35                     | Complete |
| **Total**                                       |                                 | **35 + 4 regressions** |          |
