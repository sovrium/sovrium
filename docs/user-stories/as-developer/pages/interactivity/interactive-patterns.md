# Interactive Patterns

> **Feature Area**: Pages - Interactive UI Patterns
> **E2E Specs**: `specs/pages/interactivity/interactive-patterns/`

---

## Overview

Sovrium provides declarative interactive patterns that connect components together — modals, dynamic dropdowns, debounced search bars, conditional visibility, toast notifications, and automation actions. These patterns are all configuration-driven and require no custom code.

User stories below are grouped by the consolidated spec files so each merged story stays under the 30-AC cap while keeping whole sub-stories together.

---

## US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-INTERACTIVE-UI-LIFECYCLE: Interactive UI Lifecycle

**As a** developer,
**I want to** configure modal lifecycles, dynamic dropdowns, debounced search bars, and conditional visibility,
**so that** users can navigate overlay content, select from live data sources, search efficiently, and see only the components their context warrants.

### Configuration

```yaml
pages:
  # Modal lifecycle
  - name: product-page
    path: /products/:id
    components:
      - type: button
        content: Edit Product
        interactions:
          click:
            modal: edit-modal
      - type: dialog
        hydrate: false
        props:
          id: edit-modal
        children:
          - type: form
            action:
              type: crud
              operation: update
              table: products
  # Dynamic dropdown options
  - name: product-list
    path: /products
    components:
      # The select publishes its value as one condition on the `products`
      # channel; the container subscribes to it.
      - type: select
        props:
          id: category-filter
          placeholder: Filter by category
        dataSource:
          table: categories
          displayField: name
          valueField: id
        publishes: { bindTo: products, field: categoryId, operator: eq }
      - type: container
        dataSource:
          table: products
          bindTo: products
          sharedFilter: {}
  # Debounced search bar
  # `minQueryLength` is a TOP-LEVEL field on the `search-input` component
  # (a sibling of `props`, like `maxResults`), NOT a key inside `props`, which
  # is template/DOM passthrough. It is read by a box that publishes, and inert
  # under `scope: page`. The pause after a keystroke is the engine's: 250 ms.
  - name: product-search
    path: /products/search
    components:
      - type: search-input
        publishes: { bindTo: search-input, param: q }
        minQueryLength: 2
        props:
          id: search-input
          placeholder: Search products...
      - type: list
        props:
          id: search-results
        dataSource:
          table: products
          mode: search
          searchFields: [name, description, sku]
          bindTo: search-input
          sharedFilter: {}
          limit: 20
        listDisplay:
          itemTemplate:
            title: '$record.name'
  # Conditional visibility
  - name: home
    path: /
    components:
      - type: container
        visibility:
          when: unauthenticated
        children:
          - type: button
            content: Sign Up
            action:
              type: auth
              method: signup
              strategy: email
      - type: container
        visibility:
          when: authenticated
          roles: [admin]
        children:
          - type: link
            content: Admin Dashboard
            props:
              href: /admin
```

> **The overlay is a `dialog`.** `type: modal` is refused at config-decode time
> (`retired-types.ts`) with no alias. The trigger is
> `interactions.click.modal: <id>`. Every dialog mounts as an island, so opening
> the overlay moves focus inside its panel (`APP-PAGES-INTERACTIVE-004`);
> containment and the return of focus to the trigger are contracted in
> [`../overlays.md`](../overlays.md).

### Acceptance Criteria

| Spec ID                                         | Criterion                                                                                                                                                                                 | Status |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-INTERACTIVE-001                       | Modal opens via interaction trigger (click action)                                                                                                                                        | ✅     |
| APP-PAGES-INTERACTIVE-002                       | Clicking backdrop closes the modal                                                                                                                                                        | ✅     |
| APP-PAGES-INTERACTIVE-003                       | Pressing Escape key closes the modal                                                                                                                                                      | ✅     |
| APP-PAGES-INTERACTIVE-004                       | Opening the dialog moves focus inside its panel                                                                                                                                           | ✅     |
| APP-PAGES-INTERACTIVE-005                       | Dropdown options are resolved from the rows of the bound table, labelled by `displayField` and valued by `valueField`                                                                     | ✅     |
| APP-PAGES-INTERACTIVE-006                       | Option rows the visitor may not read are never resolved into the page, while a readable table's rows still are                                                                            | ✅     |
| APP-PAGES-INTERACTIVE-007                       | `defaultValue` matching a resolved option pre-selects it and displays that row's label                                                                                                    | ✅     |
| APP-PAGES-INTERACTIVE-008                       | Resolved options are present in the server-rendered HTML before hydration                                                                                                                 | ✅     |
| APP-PAGES-INTERACTIVE-009                       | Input triggers search after configured debounce delay                                                                                                                                     | ✅     |
| APP-PAGES-INTERACTIVE-010                       | A search box applies a typed query after a 250 ms pause, leaving its bound results list unfiltered until then                                                                             | ✅     |
| APP-PAGES-INTERACTIVE-011                       | Search results update live as user types (after debounce)                                                                                                                                 | ✅     |
| APP-PAGES-INTERACTIVE-012                       | `minQueryLength` prevents search until the minimum characters are entered: an at-threshold query filters the bound list, and dropping below the threshold returns the unfiltered baseline | ✅     |
| APP-PAGES-INTERACTIVE-018                       | `visibility` schema controls component display based on auth state                                                                                                                        | ✅     |
| APP-PAGES-INTERACTIVE-019                       | Components are server-rendered but hidden client-side when conditions unmet                                                                                                               | ✅     |
| APP-PAGES-INTERACTIVE-020                       | Hidden components do not leak sensitive data in the HTML                                                                                                                                  | ✅     |
| APP-PAGES-INTERACTIVE-021                       | Dropdown options are only the rows the row-level rule shows the visitor                                                                                                                   | ✅     |
| APP-PAGES-INTERACTIVE-UI-LIFECYCLE-REGRESSION   | User can complete full UI lifecycle workflow                                                                                                                                              | ✅     |
| APP-PAGES-INTERACTIVE-UI-LIFECYCLE-REGRESSION-2 | A table-bound dropdown resolves, gates, pre-selects and server-renders its options                                                                                                        | [ ]    |
| APP-PAGES-INTERACTIVE-UI-LIFECYCLE-REGRESSION-3 | Dropdown options follow the row-level rule                                                                                                                                                | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/overlays/dialog.ts` (the zero-JS overlay is `hydrate: false`)
- **Schema**: `src/domain/models/app/pages/components/component-types/form-controls/select.ts`
- **Schema**: `src/domain/models/app/pages/components/component-types/form-controls/select-option-source.ts`
- **Schema**: `src/domain/models/app/pages/components/component-types/data/table/selection.ts`
- **Schema**: `src/domain/models/app/pages/components/component-types/content/search-input.ts`
- **Schema**: `src/domain/models/app/pages/components/visibility.ts`

---

## US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-ACTION-FEEDBACK: Action Feedback

**As a** developer,
**I want to** show toast notifications in response to actions and trigger automations from buttons or forms,
**so that** users receive feedback about operation outcomes and can invoke backend workflows directly from the UI.

### Configuration

```yaml
pages:
  # Toast notifications
  - name: post-editor
    path: /posts/:id/edit
    components:
      - type: form
        action:
          type: crud
          operation: update
          table: posts
          onSuccess:
            toast:
              message: Post saved successfully!
              variant: success
          onError:
            toast:
              message: Failed to save post. Please try again.
              variant: error
  # Automation action
  - name: report-page
    path: /reports
    components:
      - type: button
        content: Generate Report
        props:
          variant: primary
        action:
          type: automation
          name: generate-monthly-report
          inputData:
            month: '$currentMonth'
            format: pdf
          await: true
          onSuccess:
            toast:
              message: Report generated!
              variant: success
            navigate: /reports
```

### Acceptance Criteria

| Spec ID                                            | Criterion                                                                                                                                                                                                                                                                                          | Status |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-INTERACTIVE-013                          | Toast appears from action `onSuccess` / `onError` handlers                                                                                                                                                                                                                                         | ✅     |
| APP-PAGES-INTERACTIVE-014                          | Toast supports 4 variants: success, error, warning, info                                                                                                                                                                                                                                           | ✅     |
| APP-PAGES-INTERACTIVE-015                          | Toast auto-dismisses after configurable timeout                                                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-INTERACTIVE-016                          | Multiple toasts stack without overlapping                                                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-INTERACTIVE-017                          | Toast position is configurable (top-right, bottom-center, etc.)                                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-001                   | `action.type: automation` invokes a named automation                                                                                                                                                                                                                                               | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-002                   | `inputData` with `$record.*` variables resolved and passed to automation                                                                                                                                                                                                                           | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-003                   | `await: true` waits for completion before triggering onSuccess/onError, and the button stays in its in-flight state until the run has ended                                                                                                                                                        | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-004                   | `await: false` (default) does not wait for the run: onSuccess shows as soon as the run has been accepted, never before                                                                                                                                                                             | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-005                   | Clicking an automation button actually RUNS the automation (record-create side effect observable), not just a toast, and the button is in its in-flight state until the start is answered                                                                                                          | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-006                   | `$record.*` in a button's `inputData` is substituted from the single-record `dataSource` and reaches the automation                                                                                                                                                                                | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-008                   | A button whose action is `navigate` takes the reader to its `path`, with `$record.*` filled from the record its page is for                                                                                                                                                                        | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-009                   | An awaited automation button shows its `onError` toast, never its `onSuccess` one, when the run fails, and is enabled again only once the failed run has returned                                                                                                                                  | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-010                   | A navigate button leaves the site only for a host its configured `path` names, never for one a record value supplies                                                                                                                                                                               | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-011                   | A fire-and-forget automation button is disabled, marked busy, draws a spinner and reads "Running…" until its start is answered; its `onSuccess` toast appears only once the start has been accepted, and the button then reads its own label again                                                 | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-012                   | When the start of a fire-and-forget automation is refused, its `onSuccess` toast never appears, its `onError` toast does, and the button is enabled again with focus on it                                                                                                                         | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-013                   | An awaited automation button stays in its in-flight state for as long as the run takes, and only the run's end gives it back                                                                                                                                                                       | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-014                   | A second click, or Enter, on an automation button in its in-flight state starts nothing: the automation is started exactly once                                                                                                                                                                    | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-015                   | An automation button's `pendingLabel` replaces the in-flight word, through a `$t:` key in the page language, and a French page that declares none reads « Exécution… »                                                                                                                             | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-016                   | A button that carries an icon shows the spinner in the icon's place while in flight, and its icon again once the answer is in                                                                                                                                                                      | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-017                   | Only the pressed button is in flight: another automation button on the same page stays enabled and starts its own automation meanwhile                                                                                                                                                             | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-018                   | After a press whose answer leaves the reader on the page, the focus is back on the button, never on the page's main region                                                                                                                                                                         | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-019                   | A fire-and-forget automation button whose `onSuccess` names `navigate` takes the reader there once the start is accepted, with `$record.*` filled from the record its page is for                                                                                                                  | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-020                   | An awaited automation button follows its `onSuccess.navigate` only once the run has ended, never as soon as it is accepted                                                                                                                                                                         | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-021                   | When the start is refused, or the awaited run fails, an automation button does not navigate: the reader stays on the page and reads the `onError` toast                                                                                                                                            | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-022                   | An automation button inside a dialog whose `onSuccess` sets `close` closes that dialog once the start is accepted, and a refused start leaves it open                                                                                                                                              | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-023                   | On a button, a row action or a menu item, an `onSuccess.type` other than `navigate`, and the keys only a form honours (`preserveFields`, `title`, `message`, `actions`, `showSummary`, `redirect`), are refused when the config is read, with a message naming the place and what to write instead | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-024                   | On any page action, an `onError` key other than `toast` is refused when the config is read, and so is `type: role-landing` outside an `auth` login action, each with a message naming what to write instead                                                                                        | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-025                   | On a French page, a table's button field drawn inside an edit form reads « Exécution… » while its run starts, never "Running…"                                                                                                                                                                     | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-026                   | Two presses of a page's automation sent with the same `Idempotency-Key` and the same input start one run; the second is answered with the first answer, status and body, plus `Idempotency-Replayed: true`                                                                                         | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-027                   | The same `Idempotency-Key` sent again with a different input is refused with 422 `IDEMPOTENCY_MISMATCH`, and starts no run                                                                                                                                                                         | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-028                   | A press sent with no `Idempotency-Key` is processed: two such presses start two runs                                                                                                                                                                                                               | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-029                   | A page's automation button sends an `Idempotency-Key` with every press, a different one for each press                                                                                                                                                                                             | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-031                   | An automation button whose `onSuccess` sets `reload` redraws the page once the run has ended; `reload` beside `refetch` is refused when the config is read, naming both                                                                                                                            | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-032                   | A navigate button with `openInNewTab` opens its address in a new tab with no handle on the app (another site its `path` names, or a web address its record holds), and a script address opens nothing                                                                                              | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-033                   | An automation button's `inputData` is filled from its record at every depth (a `$record.<field>` inside a nested object and inside a list reaches the automation filled), and a literal with no reference passes unchanged                                                                         | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-034                   | A button on a record whose `disabledWhen` holds is drawn `aria-disabled` and stays focusable; pressing it does not navigate, and its `disabledReason`, filled from the record, shows on hover and on focus and is its accessible description                                                       | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-035                   | A disabled automation button on a record sends nothing when pressed, and a press sent to the server with its record reference is refused with 409 `ACTION_DISABLED` and the reason                                                                                                                 | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-036                   | A button `disabledWhen` with no record-binding ancestor, and a `disabledReason` with no `disabledWhen`, are refused when the app starts                                                                                                                                                            | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-037                   | A button on a record whose binding lists only some `fields` is still disabled by a `disabledWhen` on an unlisted field, its press naming the record is refused with 409, and the page never carries the unlisted value                                                                             | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-038                   | A `disabledWhen` the server would never judge is refused when the app starts, naming where it sits: under a `system` source, on a `collection` page with no `dataSource`, in the page `layout`, or in an `app.components` template                                                                 | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-039                   | A run returning an address on an origin the action's `allowOrigins` lists sends the member to it, a localhost origin over plain http included outside production                                                                                                                                   | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-040                   | A run returning a look-alike origin, a script address, any address with no list, or a localhost one in production or on a server whose `BASE_URL` is a public host is refused, the member stays and `onError` is shown                                                                             | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-041                   | `allowOrigins` never widens a `navigate` written out, which is refused when the config is read                                                                                                                                                                                                     | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-042                   | An endpoint form's `onSuccess` follows the same rule: a listed origin is followed, any other is refused                                                                                                                                                                                            | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-043                   | A button placed straight on a page bound to one record is disabled by its `disabledWhen` with its reason, and runs on a record that does not match                                                                                                                                                 | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-OUTCOME-REGRESSION    | An operator starts automations that move on, close their dialog or are refused, and a failure never moves them                                                                                                                                                                                     | [ ]    |
| APP-PAGES-INTERACTIVE-ACTION-PENDING-REGRESSION    | An operator starts automations on a slow connection, presses twice, and is told the truth once                                                                                                                                                                                                     | [ ]    |
| APP-PAGES-INTERACTIVE-ACTION-FEEDBACK-REGRESSION   | User can complete full action feedback workflow                                                                                                                                                                                                                                                    | [ ]    |
| APP-PAGES-INTERACTIVE-AUTOMATION-BUTTON-REGRESSION | Automation buttons run their automation and substitute `$record.*` inputData                                                                                                                                                                                                                       | ✅     |

### An address the run returned, on an origin the action lists (`-039` … `-042`)

A "Join" button runs an automation that opens a payment checkout, and the member must land on the page the provider returned.

```yaml
- type: button
  content: Join
  action:
    type: automation
    name: create-checkout-session
    await: true
    onSuccess:
      navigate: $response.output.url
      allowOrigins: ['https://checkout.stripe.com']
    onError:
      toast: { message: The payment page could not be opened. Please try again., variant: error }
```

An answered action moves the reader within the app, so `onSuccess.allowOrigins` lets one action name the exact origins it trusts (`https://host` or `https://host:port`, no path, no wildcard). It is read only when `navigate` is a lone `$response.<path>` reference to what the run answered.

- The returned address is compared with the list exactly, so `https://checkout.stripe.com.example.net` never matches; a script address, another origin or no list at all is refused, the member stays and `onError` is shown.
- A `navigate` written out as another site's address stays refused when the config is read, whatever the list says: the list is never read beside it.
- `http://localhost` (any port) is accepted only while the server's address is local, for testing a checkout locally: it is dropped when `BASE_URL` or the bind address is a public host, or `NODE_ENV` is production.
- An endpoint form's `onSuccess` follows the same rule through the same check.

### A button disabled by its record (APP-PAGES-INTERACTIVE-ACTION-034 .. -038)

Decisions: DEC-692, DEC-693.

```yaml
pages:
  - name: project
    path: /projects/:id
    components:
      - type: container
        dataSource: { table: projects, mode: single, param: id }
        children:
          - type: button
            label: Réserver un sprint
            disabledWhen: { field: credit_balance, lt: 8 }
            disabledReason: Il vous faut au moins 8 crédits, il en reste $record.credit_balance.
            action: { type: navigate, path: /projects/$record.id/sprint }
```

`disabledWhen` is the record grammar `visibleWhen` and `visibility.record` use, so it is valid only under a record binding. Where it holds, the button stays in place and focusable, marked `aria-disabled` (never the native `disabled`, which would drop it from the tab order and from the reader's view of why), and a press does nothing. `disabledReason` shows in a tooltip on hover and on focus, and an always-present visually-hidden node carries it as the button's accessible description. With no reason the button is disabled without a tooltip. The server decides the verdict on the whole record, so the condition may name a field the reader cannot read; an automation the button would start is refused by the server with 409 when its press names a record where the condition holds. Unlike `props.disabled`, which is the same on every record.

A binding that lists only some `fields` still has its buttons judged on the whole record: the read also fetches the columns a `disabledWhen` reads and the record's `id`, judges, and hands the page only the listed columns, the `id` its press names, and the verdict (`-037`). A `disabledWhen` written where no row of a declared table is drawn — under a `system` source, on a `collection` page with no `dataSource`, inside a template placed from `app.components` — would never be judged, so each is refused when the app starts with a message saying where to write it; a page `layout` holds only a `sidebar`, so a button there is refused as an unknown key (`-038`).

A page may itself be bound to one record (`dataSource` on the page). A button placed straight on it is judged as one inside a single-record container is, and its press names the record (`-043`).

### Automation-Button Trigger Contract

A page `button` with `action: { type: 'automation', name: '<n>' }` **runs** the named automation
when clicked — it does not merely render a toast. The contract is the one the CRUD-form island uses
for `action.type: automation` submissions:

1. Clicking the button POSTs `POST /api/automations/:name/form-action` with
   `{ inputData: <action.inputData> }`. This is the anonymous, role-free
   trigger entry point (`handleFormAction`) — the same one
   `submit-pipeline.ts::submitAutomationForm` already uses — so the button
   works for any page visitor, not just admins.
2. Before the POST, `$record.<field>` tokens in `inputData` are substituted
   from the page's single-record `dataSource` record (the `_record` resolved by
   `applySingleRecordToComponent`), so a button on a record-detail page can pass
   `$record.id` as automation input. Inside the automation those values are read
   at `{{trigger.data.body.<key>}}` (the endpoint wraps `inputData` as
   `{ body: inputData }`).
3. **The route parameters are the SECOND source, and they need no `dataSource`
   at all.** `renderAutomationButton` builds the substitution context as
   `buildRecordContext(_record, routeParams)` — literally
   `{ ...routeParams, ..._record }` — so on a `/tickets/:id` route
   `$record.id` resolves to the URL segment even when the page declares no
   binding, and a bound `_record` field always wins over a segment of the same
   name. That is the `renderCrudDeleteButton` precedent
   (`record['id'] ?? routeParams?.['id']`) applied to `inputData`, and it is
   what makes an Escalate button work on a detail ROUTE before the page grows a
   single-record source.

   Two limits:

   - only an **automation** action. The `$record.` of a standalone `fetch` button is filled under a
     record binding, never from the route.
   - only **`inputData`**. The button's `content`, `props` and `label` are never substituted from
     route params — `$param.<name>` is the spelling that works there.

The decode rule that requires a record-binding ancestor for every `$record.<field>`
(`src/domain/models/app/pages/record-reference-validation.ts`) recognises exactly this shape and
nothing wider: a `$record.<name>` in an automation action's `inputData` is admitted when `<name>` is
a `:segment` the page's own `path` declares. A field the path does not declare is refused, because
`routeParams` carries only the declared segments and anything else resolves to the empty string.

4. The button surfaces success/failure (the existing `onSuccess.toast` /
   `onError.toast` envelope) based on the POST result.

### In-flight state

Every pending control follows one convention:

1. **From the press to the answer** the button is `disabled`, carries
   `aria-busy="true"`, draws the house spinner (in place of its icon, when it
   has one) and reads a word naming what it does, in the page language:
   "Running…" / « Exécution… » unless `pendingLabel` says otherwise. The ink
   stays full; the dimmed `disabled` look is for controls that cannot be used,
   not for one that is working.
2. **A second press or Enter is ignored**, never queued: one press, one run.
3. **How long "in flight" lasts follows `await`.** Awaited: until the run ends (the press route
   answers when it does). Fire-and-forget: until the start is accepted — and `onSuccess` shows
   **after** that 2xx, not on the press. A refused start shows `onError` and never `onSuccess`.
4. **Only the pressed button locks.** Its neighbours stay usable.
5. **On an error answer** the button is given back with its own label, focus
   returns to it (a `disabled` control that had focus otherwise drops a
   keyboard user to `<body>`), and then `onError` shows.
6. **No minimum time**: a fast answer simply ends the state. The spinner
   stands still under `prefers-reduced-motion`.
7. **Only the outcome is announced** to assistive technology (the toast's
   `role="status"` / `role="alert"`); the busy button already says it is
   working.

8. **A success that leaves the page keeps the control in flight** until the page unloads: a
   `navigate` or redirect to another path or query, a `reload`, a success page's redirect, a `crud`
   form's move to another page, an `auth` form's `navigate`. A target that is only an anchor
   (`#done`) or opens a new tab does not leave, and gives the control back. A page shown again from
   the back-forward cache shows every such control at rest.
9. **An overlay waits for its pending action**: while a pending control sits inside a dialog,
   drawer, record drawer or popover, Escape and a click outside or on the backdrop do not close it,
   and its own close button and Cancel are disabled. A close the action itself asks for on success
   still closes it.

The same rules hold for a `fetch` button ("Sending…" / « Envoi… »), a page
form posting to an `endpoint`, a table row action, a `crud` delete ("Deleting…"
/ « Suppression… ») and a `crud` save ("Saving…" / « Enregistrement… »), each
with its own `pendingLabel` where the action has one.

### Once the press is answered: toast, close, then move on

Every page action has one vocabulary for what happens once it is answered, in one order (DEC-508):

1. **The toast** (`onSuccess.toast` / `onError.toast`).
2. **The same-page effect** of a `fetch` action (`status`).
3. **`close`** — the dialog, drawer, record drawer or popover the control sits
   in closes; with two nested, only the innermost. A control in no overlay has
   nothing to close and the key does nothing there (it is not refused, because
   whether a component ends up inside an overlay depends on references a
   decode-time check cannot follow).
4. **Leaving the page** — `navigate` (with `$record.*` filled from the record
   the control has, and for a `fetch` action `$response.<field>` from the body
   it got back), or `reload`.

A failure runs none of 2–4: the control is given back with the focus on it and the `onError` toast
shows. An automation's success is the accepted start, or with `await: true` the run's end — so an
awaited button navigates only once the run has ended. A toast shown just before an immediate
navigation is gone with the page.

**What a button cannot ask for is refused, not ignored.** `onSuccess.type` `reset`, `message` and
`successPage`, and the keys only a form honours (`preserveFields`, `title`, `message`, `actions`,
`showSummary`, `redirect`), mean nothing on a button, a row action or a menu item; `onError` takes
only `toast` anywhere on a page; `role-landing` belongs to an `auth` login. Each is refused when the
config is read, with a message that names the place and what to write instead (ACTION-023,
ACTION-024). The schema itself is not narrowed — an automation's own `onError` reuses the same shape
on the server — so the refusal is a placement rule, applied where the action sits.

**Showing what the run changed (ACTION-031).** Every write refreshes the elements of the page that
read what it changed, with no key. An automation's `onSuccess` also takes `reload`, which redraws
the page, with the timing of every other success effect: after the accepted start, or with `await:
true` after the run has ended. A page showing what the run writes wants `await: true`, or the redraw
can come before the writes. `reload` is refused beside `close` and `navigate`. An automation's
`onError` does not take it, since a failed run changed nothing to re-read. The row action and menu
item carrying an automation take the same key.

**A new tab to another site (ACTION-032).** ACTION-010 holds a same-tab navigation to a host its
configured `path` names, so a value a record supplies can never choose the site the reader is sent
to in place of the app. A new tab is a different gesture: the app stays open behind it and the tab
gets no handle on it (`noopener,noreferrer`). It follows the rule a grid's new-tab navigation
follows (`APP-PAGES-DATATABLE-LINKS-003`) and a `url` cell's link: a path on this site or an
`http(s)` address, a record's included; a script address opens nothing. Pointer:
`buildNavigateClick` in `src/presentation/render/elements/button-navigate-action.ts`, with
`toSafeRedirectPath` for the same tab and `toSafeAssetUrl` (`src/domain/kernel/url/`) for a new one.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/action.ts` -> `AutomationActionSchema`
- **Schema**: `src/domain/models/app/pages/toasts.ts`
- **Client runtime**: `src/presentation/islands/runtime/client-core-runtime.ts` -> `setupAutomationButtonHandlers`
- **Renderer**: `src/presentation/render/elements/button-renderer.tsx` -> `renderAutomationButton`; `src/presentation/render/elements/button-action-builders.ts` -> `buildAutomationDataAttributes`
- **Trigger endpoint**: `src/presentation/api/automations/routes.ts` -> `handleFormAction` (`POST /api/automations/:name/form-action`)
- **Form path**: `src/presentation/islands/crud-form-island/submit-pipeline.ts` -> `submitAutomationForm`
- **`$record.*` substitution helper**: `src/domain/models/app/pages/substitute-record-vars.ts`
- **Record context (`_record` over `routeParams`)**: `src/presentation/render/elements/button-action-builders.ts` -> `buildRecordContext` / `resolveInputDataRecordVars`
- **Decode rule for the route-param binding**: `src/domain/models/app/pages/record-reference-validation.ts` -> `recordReferenceViolations`

---

## US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-FETCH-BUTTON: Standalone Button Fetch Action

**As a** developer,
**I want to** wire a standalone page `button` to a `type: 'fetch'` action that can save a native file (`mode: download`) or run a destructive call behind a confirmation prompt,
**so that** any standalone write/download gesture (e.g. the admin RGPD self-service export + erase) is expressed as pure config, dispatched through the same shared action runtime as the table per-row actions.

A standalone `button`'s `action` accepts the full `FetchActionSchema`, and the button's top-level `confirm` gates that action. `mode: download` and the inline-alertdialog confirm gate behave on it as they do on a table row action.

### Configuration

```yaml
pages:
  - name: projects
    path: /
    components:
      # mode: download — saves a native file named by `filename` (not a fetch+toast)
      - type: button
        content: Exporter les projets
        action:
          type: fetch
          mode: download
          url: /api/tables/projects/records
          filename: projets.json
      # confirm-gated destructive fetch — a DELETE behind the top-level `confirm`
      - type: button
        content: Supprimer le projet
        confirm: Cette action est irréversible. Confirmer la suppression du projet ?
        action:
          type: fetch
          method: DELETE
          url: /api/tables/projects/records/1
          onSuccess:
            type: toast
            variant: success
            message: Projet supprimé
```

### Acceptance Criteria

| Spec ID                                               | Criterion                                                                                                                                                                                                                                                                                                                                                                      | Status |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-INTERACTIVE-FETCH-BUTTON-001                | A standalone button with `action.mode: download` saves a native file named by `filename` (a browser `download` event), not a background fetch+toast                                                                                                                                                                                                                            | ✅     |
| APP-PAGES-INTERACTIVE-FETCH-BUTTON-002                | A standalone button with a top-level `confirm` over a destructive `method: DELETE` fetch surfaces an inline `alertdialog`; cancel suppresses the DELETE, confirm fires exactly one                                                                                                                                                                                             | ✅     |
| APP-PAGES-INTERACTIVE-FETCH-BUTTON-003                | A standalone fetch button is disabled, marked busy, draws a spinner and reads "Sending…" until its request is answered, a second press sends nothing more, and the answer gives it back its own label                                                                                                                                                                          | ✅     |
| APP-PAGES-INTERACTIVE-FETCH-BUTTON-004                | A fetch button's `pendingLabel` replaces the in-flight word, through a `$t:` key in the page language, and a refused request gives the button back with focus on it and shows its `onError` toast                                                                                                                                                                              | ✅     |
| APP-PAGES-INTERACTIVE-FETCH-BUTTON-005                | A fetch button whose `onSuccess` reloads the page stays in flight from the answer until the page reloads, so it cannot be pressed again in between                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-INTERACTIVE-FETCH-BUTTON-006                | A fetch button whose `onSuccess.navigate` reads `$response.<field>` goes to the address built from the JSON body its request returned, and a refused request does not navigate                                                                                                                                                                                                 | ✅     |
| APP-PAGES-INTERACTIVE-FETCH-BUTTON-007                | A fetch button inside a dialog whose `onSuccess` sets `close` closes that dialog once its request succeeds, after its toast; a refused request leaves the dialog open                                                                                                                                                                                                          | ✅     |
| APP-PAGES-INTERACTIVE-FETCH-BUTTON-008                | A fetch button that sits in no overlay and sets `onSuccess.close` succeeds like one that does not: its toast shows, the page stays where it is, and no error is raised                                                                                                                                                                                                         | ✅     |
| APP-PAGES-INTERACTIVE-FETCH-BUTTON-OUTCOME-REGRESSION | An operator creates an invoice from a dialog and lands on it, and a refused request leaves everything where it was                                                                                                                                                                                                                                                             | [ ]    |
| APP-PAGES-INTERACTIVE-FETCH-BUTTON-PENDING-REGRESSION | An operator bans an account from a slow page, presses twice, and one request leaves                                                                                                                                                                                                                                                                                            | [ ]    |
| APP-PAGES-INTERACTIVE-FETCH-BUTTON-REGRESSION         | A standalone button downloads via `mode: download`, then deletes behind a confirm gate (cancel suppresses, confirm fires). Regression, dual-dialect                                                                                                                                                                                                                            | ✅     |
| APP-PAGES-INTERACTIVE-FETCH-BUTTON-009                | A fetch button shows the progress cursor while its request is on its way, never the pointer, and the pointer again once answered                                                                                                                                                                                                                                               | ✅     |
| APP-PAGES-INTERACTIVE-FETCH-BUTTON-CURSOR-REGRESSION  | A busy fetch button shows the progress cursor                                                                                                                                                                                                                                                                                                                                  | [ ]    |
| APP-PAGES-INTERACTIVE-FETCH-BUTTON-010                | A button on a record carrying `editSelect` opens, when pressed, a menu named by `editSelect.label` whose radio items are the options by their labels, the record's current value checked; picking one sends the button's action once, with the pick in place of `$record.<field>` and every other record value unchanged, then closes the menu and shows the `onSuccess` toast | ✅     |
| APP-PAGES-INTERACTIVE-FETCH-BUTTON-011                | With `multiple`, the menu holds check items preset to every value of the record's list, nothing is sent until the `saveLabel` item is pressed, and saving sends the picked list in the order the options list them; saving with nothing checked sends an empty list                                                                                                            | ✅     |
| APP-PAGES-INTERACTIVE-FETCH-BUTTON-012                | In a list row template, each row's button is pre-filled from its own record, and its pick is sent for that record                                                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-INTERACTIVE-FETCH-BUTTON-013                | A pick whose request is refused shows the `onError` toast in the destructive style and never the `onSuccess` one, and the button can be pressed again, its menu still pre-filled from the stored value                                                                                                                                                                         | ✅     |
| APP-PAGES-INTERACTIVE-FETCH-BUTTON-014                | A button `editSelect` with no record-binding ancestor, and one declaring neither `options` nor `optionsSource`, are refused when the app starts                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-INTERACTIVE-FETCH-BUTTON-015                | A button in a row template of a `dataSource.system` read is pre-filled from its row and sends the pick for that row, and once its region has re-read itself the button in the new markup still opens its picker                                                                                                                                                                | ✅     |
| APP-PAGES-INTERACTIVE-FETCH-BUTTON-016                | A button `editSelect` in front of an action that is not a `fetch` (a `navigate`, a `crud` update) is refused when the app starts, the message naming the button by its label, `editSelect` and the rule that the picker only feeds a `fetch` action                                                                                                                            | ✅     |
| APP-PAGES-INTERACTIVE-FETCH-BUTTON-017                | A `mode: download` button with `bindTo` naming a channel requests its `url` with the channel's current params added when pressed: after the reader picks a status and types a search, the request carries both, a param the channel publishes replaces the one written in the `url`, and a control the reader cleared sends nothing                                            | ✅     |
| APP-PAGES-INTERACTIVE-FETCH-BUTTON-018                | `bindTo` on a `fetch` action whose `mode` is `fetch` is refused when the app starts, the message naming the button by its label, `bindTo` and the two modes that take it                                                                                                                                                                                                       | ✅     |
| APP-PAGES-INTERACTIVE-FETCH-BUTTON-019                | A download or navigate button whose `bindTo` names a channel no control on the page publishes on starts with a load warning naming the button and the channel, and a channel that only such a button reads is not reported as unheard                                                                                                                                          | ✅     |
| APP-PAGES-INTERACTIVE-FETCH-BUTTON-020                | A fetch button whose `url` takes the page's segment (`$param.<name>`) requests the address its author wrote, the segment in its place as one segment, and so does the `actionUrl` its toast's action button posts to; a segment that cannot be one sends nothing and the button shows its `onError`                                                                            | ✅     |

### A button that asks for a value first (APP-PAGES-INTERACTIVE-FETCH-BUTTON-010 .. -016)

A table row action can carry `editSelect`: a picker preset to the row's value whose pick replaces `$record.<field>` in the action. A button drawn on ONE record — on a record page, in a card — takes the same `editSelect`, under the rule `disabledWhen` follows: valid only under a record binding, refused at startup elsewhere, because off a record there is no value to pre-fill and nothing to replace.

```yaml
pages:
  - name: deal
    path: /deals/:id
    components:
      - type: container
        dataSource: { table: deals, mode: single, param: id }
        children:
          - type: button
            label: Changer l’étape
            editSelect:
              field: stage
              label: Étape
              options:
                - { value: lead, label: Prospect }
                - { value: qualified, label: Qualifié }
                - { value: won, label: Gagné }
            action:
              type: fetch
              url: /api/deals/$record.id/stage
              method: POST
              body: { value: $record.stage } # the pick
              onSuccess: { type: toast, message: Étape mise à jour }
              onError: { type: toast, variant: destructive, message: Étape refusée }
```

The picker is the anatomy the row-actions menu already draws: a menu named by `editSelect.label`, radio items for one value (picking commits), check items for a list with `multiple` (the `saveLabel` item commits). `options` or `optionsSource` states the choices exactly once, as on a row action. A `confirm` on the same button is not combined with the picker by these criteria. The binding may be a table or a `dataSource.system` read (`-015`): the operator console's account page puts its role and group pickers on buttons under the directory read, and its writes re-read that region, so a button arriving in re-read markup still opens its picker.

The picker feeds a `fetch` action only: it is the request body that receives the pick in place of `$record.<field>`. A button carrying `editSelect` in front of a `navigate` or a `crud` action is refused when the app starts, beside the record-binding refusal, naming the button and the rule (`-016`). Decision: DEC-714.

### An export that carries the filters (APP-PAGES-INTERACTIVE-FETCH-BUTTON-017 .. -019)

A download button's `url` is fixed when the page is drawn, while the filters of the grid beside it reach that grid through a channel. The action reads the same channel, with the same two keys a subscriber uses, so an Export CSV exports the rows the grid shows:

```yaml
# components of an invoices page
- type: native-select
  props: { id: status-filter, label: Status }
  emptyOption: { label: All statuses }
  options:
    - { value: draft, label: Draft }
    - { value: paid, label: Paid }
  publishes: { bindTo: invoice-filter, param: status }
- type: button
  content: Export CSV
  action:
    type: fetch
    mode: download
    url: /api/invoices/export?format=csv
    filename: invoices.csv
    bindTo: invoice-filter # the channel whose params join the url
```

When the button is pressed, the channel's current params join the `url`'s query as they would join a subscriber's static `query`: a channel value replaces a param of the same name already in the `url`, and a control the reader cleared adds nothing. `sharedFilter.params` picks which keys travel, as on a subscriber. Only `mode: download` and `mode: navigate` take `bindTo`, since both are a GET to a fixed address; with `fetch` or `oauth` the app refuses to start. A channel nothing on the page publishes on gets the load warning a subscriber gets, naming the button by its label (`-019`); and a button reading a channel counts as its listener, so controls whose only reader is the export are not reported as publishing to nobody.

Pointers: `src/domain/models/app/pages/components/action-fetch-channel.ts` (the two keys, accepted on every mode so the refusal can name the button), `src/presentation/islands/runtime/fetch-action-dispatch-modes.ts` (the button reading the channel when pressed) and `src/domain/models/app/pages/fetch-channel-validation.ts` (the start-time refusal beside `mode: fetch` or `mode: oauth`). Decision: DEC-1204.

### A refreshed region keeps its behaviour

A `container` bound to a `dataSource.system` is rendered on the server: `fetchSystemRows` (`src/presentation/api/runtime/page-endpoint-readers.ts`) reads the endpoint in process, as the page's reader, inside the page render pipeline and expands the row template into the HTML. When a write makes the region read itself again, the swapped-in markup keeps every client behaviour bound at hydration: confirm gates, action buttons, `$session` template resolution and navigation tracking (`APP-PAGES-INTERACTIVE-ACTION-EFFECTS-009`).

### E2E spec ID → file mapping

| Spec ID range                                                                                            | Spec file                                                                               |
| -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| APP-PAGES-INTERACTIVE-FETCH-BUTTON-001 .. -018 + -REGRESSION + -PENDING-REGRESSION + -OUTCOME-REGRESSION | `specs/pages/interactivity/interactive-patterns/standalone-button-fetch-action.spec.ts` |

### `openInNewTab` — a navigation that keeps the page open

A `fetch` action in `mode: navigate` replaces the page. `openInNewTab: true`
opens its address in a new tab instead, with `noopener,noreferrer`, so the page
it shows has no handle on the one that opened it. It is accepted only with
`mode: navigate`; on any other mode validation refuses it and names the mode,
since a request opens no page. The same key exists on the row-click `navigate`
action. It is not `target`, which on a fetch action already names the sibling
an `onSuccess.status` fills.

Whatever the tab, the address a navigation follows is checked first: a same-origin absolute path or an `http(s)` address, nothing else — anything else does not navigate. Both halves are specified with the grid in [`data-table.md` → US-PAGES-DATA-COMPONENTS-DATA-TABLE-LINKS](../data-components/data-table.md#us-pages-data-components-data-table-links-links-and-new-tab) (`APP-PAGES-DATATABLE-LINKS-003`, `-005`, and `APP-PAGES-INTERACTIVE-ACTION-007` for the address check).

### Closing its overlay and moving on (FETCH-BUTTON-006 .. -008)

A `fetch` button's `onSuccess` takes the same two exits as every other page action: `close` and
`navigate`. `navigate` may read `$response.<field>`, so a "Create invoice" button can open the
invoice the endpoint just created (`/invoices/$response.id`). Both run after the toast, `close`
first. `close` on a button that sits in no overlay does nothing and raises nothing (-008).

`navigate` is refused beside `reload` and `status`, and in any `mode` but `fetch` — see
ACTION-EFFECTS-013 and -014.

### Fetch-Button Mode + Confirm Contract

A standalone page `button` whose `action: { type: 'fetch', mode: 'download', … }` (or `mode: 'fetch'` gated by the top-level `confirm`) dispatches through the SHARED client action runtime (`executeFetchAction`) — the same runtime the table per-row action column uses:

1. A `mode: download` action saves the `url` as a native file (a `download`-attributed anchor click, named by `filename`), NOT a background `fetch` that paints a toast.
2. A top-level `button.confirm` over the action surfaces an inline `alertdialog` (its accessible name is the `confirm` prompt; the confirm affordance re-uses the button's label, the standalone analog of `action-cell.tsx`). Cancelling suppresses dispatch; confirming dispatches the action.
   from the renderer, and route the client handler through `executeFetchAction` (injecting an
   inline-alertdialog confirm gate + `showToast`) — exactly as the table per-row path
   already does via `action-cell.tsx` + `row-actions.ts`.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/action.ts` → `FetchActionSchema` (`mode`, `confirm`, `confirmMessage`, `filename`)
- **Schema**: `src/domain/models/app/pages/components/component-types/interactive/button.ts` → `buttonFields` (`confirm` gates the action; `action` accepts a `FetchAction`)
- **Shared client runtime**: `src/presentation/islands/runtime/action-executor.ts` → `executeFetchAction`
- **Renderer**: `src/presentation/render/elements/button-action-builders.ts` → `buildFetchDataAttributes`
- **Client runtime**: `src/presentation/islands/runtime/fetch-button-runtime.ts` → `setupFetchButtonHandlers`
- **Per-row path**: `src/presentation/islands/data-table/row-actions/action-button.tsx` (inline alertdialog confirm) + `src/presentation/islands/data-table/row-actions/row-action-handler.ts` (`executeFetchAction` dispatch)

---

## US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-CONFIRM-OBJECT: Object-Form Confirm Gate

**As a** developer, **I want to** express a component `confirm` as an OBJECT (as well as a string) with a separate dialog title, a `dialog`/`alertdialog` role, a type-to-confirm input, and confirm/cancel label overrides, **so that** a serious destructive gesture (e.g. an account erasure) can require the user to retype their own email before the action fires — all as pure config.

A component `confirm` is a `ConfirmGate` UNION: a STRING (the prompt), or an OBJECT with a `title` distinct from the body `message`, a `role` (`alertdialog` default, or `dialog`), a type-to-confirm `input` whose `matchValue` supports the `$session.email` token (composes the session binding — retype your OWN email), and `confirmLabel`/`cancelLabel` overrides. The button, the table action column, and the record-bound drawer's footer action take it.

### Configuration

```yaml
pages:
  - name: account
    path: /
    components:
      - type: button
        content: Demander l'effacement
        confirm:
          title: Confirmer l'effacement
          message: L'effacement est définitif et irréversible.
          role: dialog
          input:
            label: Saisissez votre adresse e-mail
            matchValue: $session.email
          confirmLabel: Effacer
          cancelLabel: Annuler
        action:
          type: fetch
          method: POST
          url: /api/account/delete
          body: { confirm: $session.email }
```

### Acceptance Criteria

| Spec ID                                           | Criterion                                                                                                                                                                                                                                      | Status |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-001          | An object-form `confirm` opens a `role="dialog"` whose accessible name is the separate `title`, with the body `message` distinct from it                                                                                                       | ✅     |
| APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-002          | The type-to-confirm `input` keeps the confirm affordance disabled until the caller retypes their own email (`matchValue: $session.email`), then dispatches                                                                                     | ✅     |
| APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-003          | `confirmLabel` overrides the confirm-button text (distinct from the trigger label) and `cancelLabel` overrides cancel                                                                                                                          | ✅     |
| APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-REGRESSION   | An object-form confirm opens a titled dialog, gates the confirm on `$session.email`, overrides the labels, then dispatches. Regression                                                                                                         | ✅     |
| APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-004          | A type-to-confirm `matchValue` asks for an escaped record token (`\$record.title`) as the token itself, without the backslash, while an unescaped token beside it is filled from the row the gate belongs to                                   | ✅     |
| APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-REGRESSION-2 | An operator retires a template by typing a phrase that quotes a record token as written                                                                                                                                                        | ✅     |
| APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-005          | A `button` on a record page fills `$record.*` in its confirm `title`, `message` and type-to-confirm `matchValue` from the page's record, and prints an escaped token (`\$record.name`) as written                                              | ✅     |
| APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-006          | In that confirm, a field the reader may not read fills with nothing, and its value never reaches the page she is served                                                                                                                        | ✅     |
| APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-REGRESSION-3 | A buyer deletes a supplier from its record page after typing its slug                                                                                                                                                                          | ⏳     |
| APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-007          | A record value that holds the text of a token (`$session.email`) is asked for and printed in that confirm as written, never resolved for the reader                                                                                            | ✅     |
| APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-REGRESSION-4 | A buyer removes a supplier whose reference reads like a session token, by typing that reference                                                                                                                                                | ✅     |
| APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-008          | A row action confirm prints and asks for row values that hold the text of session tokens (`$session.email`, `$session.user.email`) as written, never resolved for the reader                                                                   | ✅     |
| APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-009          | A button `confirm` carrying a type-to-confirm `input` opens a modal alert dialog (focus moved inside, its field visibly labelled) that Escape and Cancel dismiss without firing the action; a confirm without an `input` keeps its inline gate | ✅     |
| APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-010          | A button `confirm` uses the destructive button only for a destructive action (a button that declares `variant: destructive`, or one whose request is a `DELETE`) and the default button otherwise                                              | ✅     |
| APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-011          | A confirm declared `irreversible` fills its verb in solid destructive, and a reversible one keeps the tint                                                                                                                                     | ✅     |
| APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-012          | A type-to-confirm gate sets its message on the left edge of its title and lets it run the full width of the dialog, as a plain confirm does                                                                                                    | ✅     |
| APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-013          | A button that starts an automation asks its `confirm` first, as an object, as a string or with a phrase to type: dismissing it starts nothing, and confirming it starts the automation once                                                    | ✅     |
| APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-014          | A button that signs the reader out asks its `confirm` first: cancelling keeps her signed in where she is, and confirming signs her out                                                                                                         | ✅     |
| APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-015          | A button that opens another page asks its `confirm` first: cancelling keeps the reader on the page, and confirming opens the other page                                                                                                        | ✅     |

#### A record page button names its record (APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-005, -006)

A row action and the record drawer fill `$record.*` in a confirm from the row the gate was armed for. A standalone `button` on a record page fills it from the page's record, which is known when the page is drawn, under the rules every other record text on the page follows: an escaped token prints as the token itself, and a field the reader may not read fills with nothing, which is what a row action prints for a column its reader is not sent. `$session.*` in `matchValue` resolves from the caller's own session.

#### A record value is never read as a token (APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-007)

A value the page filled is text: the gate prints it and asks for it exactly as stored, whatever it holds, and the author's own `$session.*` tokens beside it resolve (DEC-412).

#### A confirmation carries the weight of its action (APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-010)

The confirm button carries the weight of the action it confirms: destructive when the button declares `variant: destructive` or its request is a `DELETE`, the default button otherwise. Asking first is about giving the reader a moment, not about danger. A row action's confirm follows the same rule (`APP-PAGES-DATATABLE-ROWMENU-010`).

#### A row value is never read as a token either (APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-008)

A row action fills its confirm in the browser, from the row the gate was armed for. A row whose name or reference holds the text of a session token prints that text in the title and message, and the type-to-confirm asks for it as written: only that text enables the confirm.

#### A confirm asks whatever the action is (APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-013 to -015)

`confirm` asks before the action runs on every button, whatever the action: a request, a delete or an update of a record, the start of an automation, a sign-out, a move to another page. The gate and the words are the same. Dismissing it, by its cancel button or by Escape where the gate is a dialog, runs nothing.

Not covered here: a button that opens a selection picker (`editSelect`) keeps opening it at once, since choosing in the picker is already the reader's second step.

### E2E spec ID → file mapping

| Spec ID range                                                                       | Spec file                                                                         |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-001 .. -015 + -REGRESSION, -REGRESSION-2 .. -4 | `specs/pages/interactivity/interactive-patterns/object-form-confirm-gate.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/confirm-gate.ts` → `ConfirmGateSchema` (string | object)
- **Schema (consumes the union)**: `src/domain/models/app/pages/components/component-types/interactive/button.ts`, `.../data/data-table/columns.ts` (`ActionColumnItem`), `.../overlays/drawer.ts` → `drawerFields.actions` (footer action; the `RecordDrawerActionSchema` shape it holds still lives in `record-drawer.ts`)
- **Shared client gate**: `src/presentation/islands/runtime/inline-confirm-dialog.tsx` + `src/presentation/islands/runtime/confirm-gate-runtime.ts` (the vanilla-DOM gate)
- **Renderer overlay**: `src/presentation/render/elements/button-action-builders.ts` → `overlayButtonSchemaFallbacks`

---

## US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-SESSION-TEXT: Session-Bound Text

**As a** developer,
**I want to** render the signed-in caller's OWN session field (email/name/role/id) in a `text` component, and interpolate it via the `$session.<field>` token,
**so that** any app can declaratively show "logged in as X" (e.g. the admin RGPD "Mon identité" card) without hand-rolling a session fetch.

A `text` component takes a `session` field that renders the caller's chosen session value, resolved CLIENT-SIDE from `GET /api/auth/get-session` (never server-rendered or cached across users). The `$session.<field>` token is the reusable interpolation form usable in text `content`, in a confirm gate's `input.matchValue`, and in a fetch action's `body`. An anonymous caller renders nothing — the value is the caller's OWN session.

### Configuration

```yaml
pages:
  - name: identity
    path: /
    components:
      - type: text
        element: h2
        content: Mon identité
      - type: text
        element: span
        session: email # renders the signed-in caller's own email
      - type: text
        element: p
        content: Connecté en tant que $session.email # token form
      - type: text
        element: h1
        content: Welcome[, $session.name] # optional-segment form
```

### A token cannot carry its own punctuation, so a segment does

`content: 'Welcome, $session.name'` reads wrong whenever the token is empty. The SSR pass is session-less by design and strips the token, so the served bytes read `Welcome, ` — a dangling comma — for every no-JS reader and for every request before hydration, and a signed-in caller whose account carries no display name reads the same thing. The literal `, ` and the value are one grammatical unit, and a segment says so.

`visibility` cannot rescue it either: its session gates are a closed two-capability set (`admin-console`, `administer-accounts`), role-based and evaluated on the server, with no "has a name" predicate — so two sibling nodes under complementary gates is not available.

A `[ … ]` group containing at least one `$session.` token IS that unit. Every token inside resolving non-empty keeps the segment with its brackets dropped; **any** token inside resolving empty — field absent from the envelope, `null`, empty, or an anonymous caller — removes the whole segment, literals included. All-or-nothing, because a half-resolved unit is exactly the defect being prevented.

Three rules keep the grammar away from copy that never asked for it: a bracketed group carrying no `$session.` token is left verbatim (copy reading `[draft]` is untouched); groups do not nest and may not contain brackets; and a token outside any group resolves on its own.

The server drops every segment and hydration ADDS it back. That direction is the point: a heading that says `Welcome` and then grows is readable at every instant, where one that arrives empty and fills in is a layout shift on the first thing a reader looks at.

The grammar is a string convention, documented beside the token it extends in `session-binding.ts`.

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                                                                                                                                                                                                                                                                                                                           | Status |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-INTERACTIVE-SESSION-TEXT-001        | A `text` with `session: email` renders the signed-in caller's own email (resolved from the session)                                                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-INTERACTIVE-SESSION-TEXT-002        | `session: name` renders the display name, and the `$session.email` token in `content` interpolates the session value                                                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-INTERACTIVE-SESSION-TEXT-003        | An anonymous visitor sees nothing: the value is the caller's own session, never leaked or static                                                                                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-INTERACTIVE-SESSION-TEXT-004        | A caller the session can name reads the whole segment: `Welcome[, $session.name]` renders `Welcome, Alice Johnson`, and no bracket survives into the document                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-INTERACTIVE-SESSION-TEXT-005        | A segment whose token resolves empty is removed with its literals: an anonymous caller and a signed-in caller on an absent field both read `Welcome`, and the served bytes never read `Welcome, `                                                                                                                                                                                   | ✅     |
| APP-PAGES-INTERACTIVE-SESSION-TEXT-006        | A resolved display name is written as text, never as markup: a name carrying `<b>` renders those characters and creates no element                                                                                                                                                                                                                                                  | ✅     |
| APP-PAGES-INTERACTIVE-SESSION-TEXT-007        | Brackets are only a segment where a session token lives inside them: `[draft]` renders verbatim, and a bare token outside any group still resolves to the empty string                                                                                                                                                                                                              | ✅     |
| APP-PAGES-INTERACTIVE-SESSION-TEXT-008        | An `avatar` bound to `$session.image` draws the caller's own picture, falls back to initials derived from their own name, and names nobody in the served bytes. An unresolved token in `src` is an ABSENCE, never a literal, because a surviving `$session.` there is fetched as a relative URL and painted as a broken image                                                       | ✅     |
| APP-PAGES-INTERACTIVE-SESSION-TEXT-009        | `session: roleLabel` and `$session.roleLabel` read the caller's role as the app calls it: the role's declared `label`, translated into the caller's language when it is a `$t:` key, else the built-in words for a role every app carries (`Viewer`, `Admin (read-only)`), else the role name made readable; `GET /api/auth/get-session` carries the same words as `user.roleLabel` | ✅     |
| APP-PAGES-INTERACTIVE-SESSION-TEXT-010        | A `$session` token on the `/404` page reads the signed-in caller's own session, and its optional segment is dropped for an anonymous visitor, never printed raw                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-INTERACTIVE-SESSION-TEXT-REGRESSION | A signed-in caller sees their own email + name + the resolved `$session` token; an anonymous caller sees nothing                                                                                                                                                                                                                                                                    | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                | Spec file                                                                   |
| ------------------------------------------------------------ | --------------------------------------------------------------------------- |
| APP-PAGES-INTERACTIVE-SESSION-TEXT-001 .. -010 + -REGRESSION | `specs/pages/interactivity/interactive-patterns/session-bound-text.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/session-binding.ts` → `sessionFields` / `SessionFieldSchema`
- **Schema (consumes the field)**: `src/domain/models/app/pages/components/component-types/content/text.ts` (`textFields` mixes in `session`)
- **Renderer**: `src/presentation/render/registry/text-components.tsx` → `resolveSessionBinding`
- **Session source**: `GET /api/auth/get-session` (the `{ user }` envelope — `email`/`name`/`role`/`id`)

## US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-SESSION-IDENTITY: Session-Bound Operator Identity

**As a** developer building an app chrome,
**I want to** bind an `avatar` and a `dropdown-menu` trigger to the signed-in caller's own session the same way a `text` already can,
**so that** a console can name the operator it is serving — avatar, name, email — without the chrome becoming code.

`session-binding.ts` publishes `SessionFieldSchema` and documents `$session.<field>` as a string convention resolved client-side: `session-resolver.ts` fetches `GET /api/auth/get-session` and resolves every token to the empty string for an anonymous caller (`US-…-SESSION-TEXT`). Two components an app chrome is built from take the same token, with no key of their own:

- `dropdown-menu.triggerLabel` (`island-overlay-props-builders.ts`), beside its `$t:` tokens
- `avatar.src` and `avatar.label`, which fall through the avatar's own chain when the caller has no value

### Configuration

```yaml
- type: container
  children:
    - type: avatar
      size: sm
      src: $session.image # falls through to derived initials when the caller has no picture
      label: $session.name
    - type: text
      element: span
      session: email
    - type: dropdown-menu
      triggerLabel: $session.name
      menuItems:
        - { label: My account, action: { type: navigate, path: /profile } }
        - { label: Sign out, action: { type: auth, method: logout } }
```

### Acceptance Criteria

| Spec ID                                           | Criterion                                                                                                                           | Status |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-INTERACTIVE-SESSION-IDENTITY-001        | A `dropdown-menu` trigger bound to `$session.name` names the signed-in caller, and still opens its menu                             | ✅     |
| APP-PAGES-INTERACTIVE-SESSION-IDENTITY-002        | An `avatar` bound to the session falls through its own chain to the caller's derived initials                                       | ✅     |
| APP-PAGES-INTERACTIVE-SESSION-IDENTITY-003        | An unresolved `$session.` token never reaches an image `src`, where it would be drawn as a broken image                             | ✅     |
| APP-PAGES-INTERACTIVE-SESSION-IDENTITY-004        | The served bytes name nobody, so a cached page cannot leak one caller's identity to the next                                        | ✅     |
| APP-PAGES-INTERACTIVE-SESSION-IDENTITY-005        | A composed trigger holds the operator's avatar, name and email, and keeps a verb as its accessible name                             | ✅     |
| APP-PAGES-INTERACTIVE-SESSION-IDENTITY-006        | A trigger with no label draws the same chevron before and after hydration                                                           | ✅     |
| APP-PAGES-INTERACTIVE-SESSION-IDENTITY-007        | Session-bound chrome in the page and a session-bound account-menu trigger both name the caller, from one session read per page load | ✅     |
| APP-PAGES-INTERACTIVE-SESSION-IDENTITY-REGRESSION | An operator sees their own identity in the chrome, and the served bytes never carry it                                              | ✅     |

### E2E spec ID → file mapping

| Spec IDs                                                         | File                                                                                     |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| APP-PAGES-INTERACTIVE-SESSION-IDENTITY-001 .. -004 + -REGRESSION | `specs/pages/interactivity/interactive-patterns/session-bound-operator-identity.spec.ts` |

### An unresolved token never reaches an image address (`-003`)

A `$session.` token left in `src` would be requested as a relative URL and drawn as a broken image, and one left in `alt` would be read aloud. `avatar` declares the fall-back chain — `src` → `initials` → initials derived from `label` → an empty disc — and the session goes through it, so a caller with no picture reads as initials.

### The served page names nobody (`-004`)

Resolution is client-side, the SSR placeholder is identity-free, and the served bytes carry no name or email. A server-resolved identity would be cacheable, so the identity never enters the served page. The criterion is also the **control** of `-001`–`-003`, on the same app and the same fixture.

### Anonymous, and apps with no `auth:` at all

Both resolve to the same calm surface, and neither needs a branch. `fetchSessionUser` returns `undefined` on any non-2xx, and an app declaring no `auth:` mounts no `/api/auth/*` handler at all — so every token resolves to `''`, the avatar lands on the empty-disc rung of its chain, and the menu still opens.

### A composed trigger (`-005`)

A `dropdown-menu` takes `children` as its trigger (DEC-141), so a composed chip is expressible; `-005` covers it. The sibling layout in `-001`–`-004` — avatar and email BESIDE a session-labelled trigger — is the cheaper shape for an app that only wants to name its operator.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/session-binding.ts` → `SessionFieldSchema`, `sessionFields`
- **Resolver**: `src/presentation/islands/runtime/session-resolver.ts`
- **Dropdown trigger**: `src/presentation/render/registry/island-overlay-props-builders.ts` `buildDropdownMenuProps`
- **Avatar**: `src` and `label` go through the same `data-session-template` marker rather than a second resolver

---

---

## US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-ACTION-EFFECTS: Action onSuccess Client-State Effects

**As a** developer, **I want to** declare client-state effects on a fetch action's `onSuccess` — a persistent inline `role="status"` region and a redraw of the page — **so that** an action can confirm completion with a lasting badge (e.g. "Export généré") and show what it changed — as pure config.

A fetch action's `onSuccess` renders a transient TOAST. Alongside it, `status` writes a PERSISTENT inline `role="status"` region (named by `target` = a sibling element's `props.id`), and `reload` redraws the page. A sibling that reads what the action changed is refreshed after the write with no key, whether it reads a table or a `dataSource.system` endpoint.

### Configuration

```yaml
pages:
  - name: account
    path: /
    components:
      # persistent status region on success
      - type: button
        content: Générer l'export
        action:
          type: fetch
          url: /api/account/export
          onSuccess:
            type: toast
            message: Export terminé
            status: { target: export-status, message: Export généré }
      - type: text
        props: { id: export-status }
      # a sibling (system-bound) list is read again after the write, with no key
      - type: button
        content: Demander l'effacement
        action:
          type: fetch
          method: POST
          url: /api/account/delete
          onSuccess:
            type: toast
            message: Demande enregistrée
      - type: table
        props: { id: pending-erasures }
        dataSource:
          system: { endpoint: /api/admin/account/pending-erasures }
      # render a field of what came back, once, where the operator is looking
      - type: button
        content: Créer un lien de partage
        action:
          type: fetch
          method: POST
          url: /api/admin/design-system/shares
          onSuccess:
            type: toast
            message: Lien créé
            status: { target: share-token, message: 'Votre lien : $response.token' }
      - type: text
        props: { id: share-token }
      # say a failure under the control, with a Retry, instead of a toast
      - type: button
        content: Prepare export
        action:
          type: fetch
          mode: download
          url: /api/account/export
          onError:
            status:
              target: export-status
              message: Couldn’t prepare your export. Nothing was sent.
              retryLabel: Retry
```

`onError.status` is the failure twin of `onSuccess.status`: a refused request writes its `message` into the named element as a `role="alert"` region, and no error toast is raised for it. `retryLabel` draws a button inside the alert that runs the same action again — the same request, then its own `onSuccess` or `onError` — without asking its confirmation a second time. It is refused beside a toast `message` in the same `onError`.

### Acceptance Criteria

| Spec ID                                         | Criterion                                                                                                                                                                                                     | Status |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-INTERACTIVE-ACTION-EFFECTS-001        | `onSuccess.status` writes a persistent `role="status"` region on success (distinct from the transient toast)                                                                                                  | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-EFFECTS-004        | A `mode: download` action runs `onSuccess.status` too: the native file download AND the persistent `role="status"` badge both fire from one click                                                             | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-EFFECTS-005        | `onSuccess.status.message` renders a `$response.<field>` dot path from the JSON body the action's own request returned                                                                                        | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-EFFECTS-006        | A `$response.<field>` value carrying markup is written as TEXT: `<b>x</b>` shows those characters rather than emboldening anything                                                                            | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-EFFECTS-007        | A `$response.<field>` path the body does not carry resolves to the empty string, never to the literal token                                                                                                   | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-EFFECTS-009        | A confirm-gated button inside a refreshed region still opens its dialog: swapped nodes keep every client behaviour bound at hydration                                                                         | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-EFFECTS-010        | `onSuccess.reload` makes the SERVER recompose the page, and a sibling action without it re-reads nothing                                                                                                      | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-EFFECTS-011        | A failed request does not reload, so the error toast stays readable: `reload` belongs to the success branch                                                                                                   | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-EFFECTS-012        | A status target declaring `empty:hidden` is not visible before the action answers, and is visible after                                                                                                       | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-EFFECTS-013        | `onSuccess.navigate` is refused beside `reload`, `status` or `refetch`, and `close` is refused beside `reload`, each with a message naming both keys                                                          | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-EFFECTS-014        | `onSuccess.navigate` is refused on a fetch action whose `mode` is `navigate`, `download` or `oauth`, with a message naming the mode                                                                           | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-EFFECTS-020        | A failed request whose `onError` declares `status` writes its message into the named element as a `role="alert"` region and raises no toast for that failure; without `retryLabel` the alert holds no button  | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-EFFECTS-021        | `onError.status.retryLabel` draws a button inside the alert; pressing it sends the same request again without asking the confirmation a second time, and a success then clears the alert and runs `onSuccess` | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-EFFECTS-022        | A `mode: download` action whose download is refused writes its `onError.status` alert the same way, and leaves no file saved                                                                                  | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-EFFECTS-023        | An `onError` declaring both a toast `message` and `status` is refused when the config is read, with a message naming both; one declaring `status` alone needs no toast `type` or `message`                    | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-EFFECTS-024        | A region whose refresh waited for a confirmation open inside it refreshes as soon as the confirmation is cancelled, and once, after the action, when it is answered                                           | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-EFFECTS-REGRESSION | onSuccess paints a persistent status region, refetches a sibling DB-table grid, refetches a sibling system grid, fires status on a download, and renders a response field. Regression, dual-dialect           | ✅     |

### A status region that hides itself until it has something to say

An author who knows a region is empty until the action answers writes
`empty:hidden` on it, so the box does not sit in the layout meanwhile. `-012`
pins both halves of that, and only the pair is worth a criterion: the region is
NOT visible before, and IS visible after.

The first half is what makes a visibility barrier a barrier. A runtime-filled element carries no
authored `content`, so an inline display on its placeholder would beat the `empty:hidden` class and
make an empty span "visible".

The placeholder supplies a display only when neither the component's own type nor the author's
className has already declared one. The criterion's CONTROL is a sibling region of the same
contentless runtime-filled shape declaring no display utility at all: it stays visible throughout,
which is what stops "hidden before" passing on an engine that hid every empty element, or drew
nothing.

### `reload` — recomposing the page

A value the **server read before composing a byte** — the page's own language, the operator's name in the chrome, any setting resolved at render time — cannot be refreshed by re-reading one region of the page that changes it.

`onSuccess.reload: true` recomposes the whole document server-side:

- **`status` is refused at decode beside it**, with a message naming both keys. It writes into the document the reload is about to replace, so declaring both is two answers to one question with no defensible precedence. Silently dropping one of two declared effects is how an author's key becomes inert with nothing reporting it.
- **The toast is not refused and is not shown.** `type` and `message` are REQUIRED members of the shared success shape — inherited by the `fetch` action, the endpoint form and `file-upload` alike — so making them conditional would re-key the published property universe of all three for one key's sake. A `reload: true` response performs the reload, and its `message` stays as the config's own record of what succeeded rather than as text anyone reads. An author who needs the confirmation to survive wants `status` on a page that does not reload.
- **Under `mode: navigate` / `mode: oauth` it is not additionally refused.** The whole `onSuccess` slot is inert there: the document is replaced before any effect runs.

```yaml
- type: button
  content: Enregistrer la langue
  action:
    type: fetch
    method: POST
    url: /api/account/language
    body: { language: fr }
    onSuccess:
      type: toast
      message: Langue enregistrée # recorded, not displayed — the reload replaces the page
      reload: true
```

### `$response.<field>` — reading what came back

`status.message` is the one slot in a `fetch` action that can render a value the SERVER produced. Everything else on this action is write-only or leaves the page: the request body carries `$record.` references INTO the call, and `redirectKey` reads a body field only in order to navigate away from it.

The minting case is the shape of it: `POST /api/admin/design-system/shares` emits a share token exactly once, in the one response the operator asked for by clicking, and `$response.token` is where a console built from config shows it.

Three properties an author can rely on, each pinned by a criterion above:

- **A dot path into the JSON body.** `$response.token` against a flat body, `$response.record.id` against the records API's nested envelope. The body is the one the action's OWN request returned; there is no second fetch and no other source.
- **An absent path resolves EMPTY, never literal.** The same rule a form's `$record.<column>` already follows: a message reading `Your link: $response.token` against a body carrying no `token` renders `Your link: `, not the token's own name. A literal `$response.token` on screen would look like a value.
- **The value is written as TEXT, never as markup.** The region is filled with a text node, so a body field carrying `<b>x</b>` displays those characters, and no sanitiser is needed.

A `mode: download` action runs the same success effects with no body at all (`performDownload` reads a Blob), so every `$response.` reference there resolves empty by construction rather than by accident.

### Two ways of leaving are one too many (-013, -014)

`navigate` leaves the page and `reload` re-reads it, so they cannot both happen, and `navigate`
cannot sit beside `status`, which writes into the page being left. `close` cannot sit beside
`reload`, which redraws the page the overlay was on. Each pairing is refused when the config is
read, with a message naming both keys. `navigate` is also refused on a fetch action whose `mode` is
`navigate`, `download` or `oauth`: none of those waits for an answer to navigate from.

### E2E spec ID → file mapping

| Spec ID range                                                  | Spec file                                                                                      |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| APP-PAGES-INTERACTIVE-ACTION-EFFECTS-001 .. -024 + -REGRESSION | `specs/pages/interactivity/interactive-patterns/action-onsuccess-client-state-effects.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/action.ts` → `FetchActionSchema.onSuccess` (the toast slot plus `status` and `reload`)
- **Shared client runtime**: `src/presentation/islands/runtime/fetch-action-effects.ts` → `applyFetchSuccessEffects`, for a request and for a download
- **`$response.<field>` interpolation (-005..-007)**: `applyFetchSuccessEffects` takes the response body as an optional argument and substitutes `$response.` dot paths in `status.message` before writing it. A download passes none, which is why every reference resolves empty there.

---

## US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-FILL: Fill Action

**As a** developer,
**I want to** let a click on a list item or a button write a record's text into a form control on the same page,
**so that** a messaging composer can offer reusable scripts that the person inserts with one click, without copying them by hand from a dialog.

Decision: DEC-323.

### Configuration

```yaml
forms:
  - name: new-message
    submitTo: { table: messages }
    fields:
      - { kind: table-field, column: body, label: Message }
pages:
  - name: inbox
    path: /inbox
    components:
      - type: list
        props: { id: scripts, aria-label: Scripts }
        dataSource: { table: scripts }
        listDisplay: { itemTemplate: { title: $record.title } }
        onRowClick:
          type: fill
          target: composer
          field: body
          value: $record.content
          mode: append
      - type: form
        props: { id: composer }
        formRef: new-message
```

`target` is the `props.id` of a `form` (then `field` names the control by its field name) or of a standalone `input` / `textarea` (then `field` is omitted). `value` is a literal, a `$record.<field>` of the record the trigger belongs to, or a template mixing both. `mode` is `replace` (the default) or `append`.

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                   | Status |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-INTERACTIVE-FILL-001        | Clicking a list item whose `onRowClick` is a `fill` writes that item's value into the targeted form field, replacing what it held                           | ✅     |
| APP-PAGES-INTERACTIVE-FILL-002        | With `mode: append` the value is added after the text already typed, exactly as written, and the field keeps the focus with the cursor at its end           | ✅     |
| APP-PAGES-INTERACTIVE-FILL-003        | A filled field fires one bubbling `input` event, as typing does, and submitting the form sends the filled text                                              | ✅     |
| APP-PAGES-INTERACTIVE-FILL-004        | A button drawn in each row of a list template fills the form with that row's value                                                                          | ✅     |
| APP-PAGES-INTERACTIVE-FILL-005        | A standalone button elsewhere on the page fills the form with a literal value                                                                               | ✅     |
| APP-PAGES-INTERACTIVE-FILL-006        | A `fill` whose target is a standalone `textarea` component writes into it without naming a field                                                            | ✅     |
| APP-PAGES-INTERACTIVE-FILL-007        | A `fill` whose target is not on the page when it runs (a form inside a closed dialog) does nothing, logs nothing and leaves the page where it is            | ✅     |
| APP-PAGES-INTERACTIVE-FILL-008        | A `fill` whose `target` names no component id on its page is refused at startup, naming the target                                                          | ✅     |
| APP-PAGES-INTERACTIVE-FILL-009        | `sovrium validate` refuses a `fill` on a drawer footer action, naming that slot and listing the actions it accepts; a drawer footer `fetch` still validates | ✅     |
| APP-PAGES-INTERACTIVE-FILL-REGRESSION | A setter composes a reply from saved scripts, a row button and a signature                                                                                  | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                        | Spec file                                                            |
| ---------------------------------------------------- | -------------------------------------------------------------------- |
| APP-PAGES-INTERACTIVE-FILL-001 .. -009 + -REGRESSION | `specs/pages/interactivity/interactive-patterns/fill-action.spec.ts` |

### Not in this story

A `select` bound to a table whose chosen option fills another field: the three triggers above cover the composer, and a select's own change handler is a separate surface. A board drop can also run a `fill` — see `data-components/data-kanban/drop-hooks.md`.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/action-client.ts` → `FillActionSchema`; `src/domain/models/app/pages/components/action.ts` → `ActionSchema` (a button anywhere), `ListRowClickActionSchema` (a list item click)
- **List item click**: `src/presentation/islands/list/list-row-click.ts` → `runRowClick`
- **Button actions**: `src/presentation/render/elements/button-action-builders.ts` and `src/presentation/islands/runtime/fill-runtime.ts`
- **Boot check**: `src/domain/models/app/pages/fill-target-validation.ts`

---

## US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-SEEK: Seek Action

**As a** developer,
**I want to** let a button, a list item, a table row or a card move a `video` or `audio` player on the same page to a moment,
**so that** a transcript shown beside a recorded call can play the call from the moment each line was said.

Decision: DEC-691.

### Configuration

```yaml
tables:
  - name: segments
    fields:
      - { name: line, type: long-text }
      - { name: start, type: decimal }
pages:
  - name: meeting
    path: /meeting
    components:
      - type: video
        props: { id: call-player, src: /media/kickoff-call.mp4, controls: true }
      - type: list
        props: { id: transcript, aria-label: Transcript }
        dataSource: { table: segments }
        listDisplay: { itemTemplate: { title: $record.line } }
        onRowClick:
          type: seek
          target: call-player
          time: $record.start
```

`target` is the `props.id` of a `video` or `audio` component on the page. `time` is the moment in seconds: a number, or a `$record.<field>` of the record the trigger belongs to. `play` (default `true`) starts playback from there; `false` only moves the position. Only a player the browser draws can be moved: a YouTube or Vimeo address becomes an embedded frame the page cannot drive, so a seek aimed at one does nothing, while its `props.start` still applies through the embed's own address.

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                            | Status |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-INTERACTIVE-SEEK-001        | A button whose action is a `seek` moves the targeted video to that moment and plays it from there                                                                                    | ✅     |
| APP-PAGES-INTERACTIVE-SEEK-002        | With `play: false` a seek moves the position and leaves the player paused                                                                                                            | ✅     |
| APP-PAGES-INTERACTIVE-SEEK-003        | Clicking a list item whose `onRowClick` is a `seek` plays the recording from the moment that item names, each item from its own                                                      | ✅     |
| APP-PAGES-INTERACTIVE-SEEK-004        | A button drawn in each row of a list template seeks with that row's moment                                                                                                           | ✅     |
| APP-PAGES-INTERACTIVE-SEEK-005        | A seek moves an `audio` player as it moves a `video`                                                                                                                                 | ✅     |
| APP-PAGES-INTERACTIVE-SEEK-006        | Clicking a table row whose `onRowClick` is a `seek` plays the recording from that row's moment                                                                                       | ✅     |
| APP-PAGES-INTERACTIVE-SEEK-007        | Clicking a gallery card whose `onClick` is a `seek` plays the recording from that card's moment and leaves the page where it is                                                      | ✅     |
| APP-PAGES-INTERACTIVE-SEEK-008        | A `seek` whose player is not on the page when it runs — a player inside a closed dialog — does nothing, logs nothing and leaves the page where it is                                 | ✅     |
| APP-PAGES-INTERACTIVE-SEEK-009        | A `seek` whose `target` names no component on its page is refused at startup, naming the target                                                                                      | ✅     |
| APP-PAGES-INTERACTIVE-SEEK-010        | A `seek` whose `target` names a component that is not a `video` or `audio` is refused at startup, naming the target and what it is, while a target built from the record is accepted | ✅     |
| APP-PAGES-INTERACTIVE-SEEK-REGRESSION | A reader replays the moments of a recorded call from its transcript                                                                                                                  | ✅     |

A `seek` on a record drawer's footer action is refused when the config is read, as a `fill` is: that slot's handler never runs either. That refusal is a schema guarantee, held by the unit tests of the drawer footer action, not by an E2E criterion.

### E2E spec ID → file mapping

| Spec ID range                                        | Spec file                                                            |
| ---------------------------------------------------- | -------------------------------------------------------------------- |
| APP-PAGES-INTERACTIVE-SEEK-001 .. -010 + -REGRESSION | `specs/pages/interactivity/interactive-patterns/seek-action.spec.ts` |

### Not in this story

Seeking a YouTube or Vimeo embed would need each provider's player script loaded into the page, which Sovrium does not ship; the embed honours `props.start` through its own address instead (`specs/pages/media/video-component.spec.ts`, APP-PAGES-MEDIA-048). A board drop hook (`drag.onDrop`) does not run a `seek`: dropping a card is not a playback gesture.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/action-client.ts` → `SeekActionSchema`; `src/domain/models/app/pages/components/action.ts` → `ActionSchema`, `ListRowClickActionSchema`, `RowClickActionSchema`, `CardClickActionSchema`
- **Button actions**: `src/presentation/render/elements/button-action-builders.ts`
- **Client runtime**: `src/presentation/islands/runtime/seek-runtime.ts`
- **List item click**: `src/presentation/islands/list/list-row-click.ts` → `runRowClick`
- **Boot check**: `src/domain/models/app/pages/seek-target-validation.ts`

---

## US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-CLIPBOARD: Clipboard Action

**As a** developer,
**I want to** let a button or a grid row action copy a value to the reader's clipboard,
**so that** an address, a command line, a webhook URL or a key prefix can sit inline with a small Copy control instead of inside a framed code block.

### Configuration

```yaml
pages:
  - name: webhook
    path: /webhooks/:id
    dataSource: { table: webhooks, mode: single, param: id }
    components:
      - type: button
        content: Copy URL
        action:
          type: clipboard
          value: $record.url
          onSuccess: { toast: { message: Copied } }
          onError: { toast: { message: Could not copy, variant: error } }
```

`value` is a literal or a template of `$record`, `$param`, `$app` and `$t:` references, resolved on the server with the same hidden-field rule as an action's `href`: a field the reader may not read copies as empty and never reaches the page. The browser writes it on the click; when the write is refused, `onError` runs and the control returns to rest. `$env.*` is refused when the config is read, so no server secret can be copied by configuration.

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                    | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-INTERACTIVE-CLIPBOARD-001        | A button whose action is a clipboard copy puts the record value on the clipboard and shows its success toast | ✅     |
| APP-PAGES-INTERACTIVE-CLIPBOARD-002        | A row action of an action column copies the value of the row it is drawn in                                  | ✅     |
| APP-PAGES-INTERACTIVE-CLIPBOARD-003        | A copy reading a field the reader may not read copies an empty value, and the field never reaches the page   | ✅     |
| APP-PAGES-INTERACTIVE-CLIPBOARD-004        | A clipboard value reading `$env` is refused when the config is read, naming the reference                    | ✅     |
| APP-PAGES-INTERACTIVE-CLIPBOARD-005        | When the browser refuses the write, `onError` runs and the button is back at rest                            | ✅     |
| APP-PAGES-INTERACTIVE-CLIPBOARD-REGRESSION | An operator copies a webhook URL from its page and from the list, and never a secret                         | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                             | Spec file                                                                 |
| --------------------------------------------------------- | ------------------------------------------------------------------------- |
| APP-PAGES-INTERACTIVE-CLIPBOARD-001 .. -005 + -REGRESSION | `specs/pages/interactivity/interactive-patterns/clipboard-action.spec.ts` |

### Not in this story

Copying files or images, and a "copied" state drawn on the button itself beyond the toast. The clipboard is only ever written, on a gesture, never read.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/action-client.ts` → `ClipboardActionSchema`; `src/domain/models/app/pages/components/action.ts` → `ActionSchema` (and the slots that refuse `fill`, which accept it)
- **Button actions**: `src/presentation/render/elements/button-page-action-builders.ts`; `src/presentation/islands/runtime/clipboard-runtime.ts`
- **Row actions**: `src/presentation/islands/data-table/row-actions/action-button.tsx`

---

## US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-READ-STATE-GATE: Button Read-State Gate

**As a** developer,
**I want to** hide or disable a button while a data component on its page is in a given read state,
**so that** a page does not offer a second request beside the pending one it lists, nor a write over a grid it could not read.

Decision: DEC-1159.

### Configuration

```yaml
pages:
  - name: access
    path: /access
    components:
      - type: button
        content: Request access
        hiddenWhenRead: { component: pending-requests, state: [loading, nonEmpty] }
        action:
          {
            type: fetch,
            url: /api/access/request,
            method: POST,
            onSuccess: { type: toast, message: Access requested },
          }
      - type: table
        props: { id: pending-requests }
        dataSource: { system: { endpoint: /api/access/pending, rowsKey: items, idKey: id } }
      - type: button
        content: New quote
        disabledWhenRead: { channel: quotes, state: failed }
      - type: table
        dataSource: { table: quotes, bindTo: quotes, sharedFilter: {} }
```

A gate names exactly one source: `component`, the `props.id` of a `table`, `kanban`, `list`, `kpi`, `chart` or `message-scroller` on the page, or `channel`, a shared-filter channel whose subscribers all count. `state` is one of `loading`, `failed`, `empty`, `nonEmpty`, or a list of them. A re-read in flight keeps the previous state until it settles.

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                                                        | Status |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-INTERACTIVE-READ-STATE-001        | A button hidden while a named grid lists a row is not drawn over a pending request, and is drawn again without a reload once a row action empties the grid                       | ✅     |
| APP-PAGES-INTERACTIVE-READ-STATE-002        | The same button is drawn over an empty grid, and leaves once its own request is re-read as a row                                                                                 | ✅     |
| APP-PAGES-INTERACTIVE-READ-STATE-003        | A button disabled while a named grid read failed stays drawn but inert, and a Retry that reads enables it without a reload                                                       | ✅     |
| APP-PAGES-INTERACTIVE-READ-STATE-004        | A toolbar button disabled while the reads on its shared-filter channel failed stays disabled beside a usable search, and a successful re-read enables it                         | ✅     |
| APP-PAGES-INTERACTIVE-READ-STATE-005        | A read answered 404 counts as failed, so the button stays disabled                                                                                                               | ✅     |
| APP-PAGES-INTERACTIVE-READ-STATE-006        | A read gate naming no data component, or a channel no data component subscribes to, is refused at startup naming it                                                              | ✅     |
| APP-PAGES-INTERACTIVE-READ-STATE-007        | A button its source disables while loading is served disabled, and a press made before any data script has loaded sends nothing, until a read enables it                         | ✅     |
| APP-PAGES-INTERACTIVE-READ-STATE-008        | A `list`, a `kpi`, a `chart` and a `message-scroller` named by a gate each announce what they read, so the buttons that follow them change without a reload                      | ✅     |
| APP-PAGES-INTERACTIVE-READ-STATE-009        | A channel that only a `list` and a `chart` subscribe to is accepted as a gate source, and its button follows their combined read                                                 | ✅     |
| APP-PAGES-INTERACTIVE-READ-STATE-010        | A read gate, or an `openImport` action, on a row inside a `dropdown-menu` sub-menu is refused at startup naming the row, and the same gate on the sub-menu's top-level row boots | ✅     |
| APP-PAGES-INTERACTIVE-READ-STATE-REGRESSION | A requester withdraws and re-files an access request, and a toolbar waits out a failed read                                                                                      | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                              | Spec file                                                                       |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------- |
| APP-PAGES-INTERACTIVE-READ-STATE-001 .. -010 + -REGRESSION | `specs/pages/interactivity/interactive-patterns/button-read-state-gate.spec.ts` |

### Not in this story

Row actions and drawer footer buttons do not take the keys. `disabledReason` does not describe a read gate: the failed grid draws its own notice. Neither key is a permission: both are decided in the browser after the read, so who may see a button stays `visibility`'s question.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/read-state-gate.ts` → `ReadStateGateSchema`; `src/domain/models/app/pages/components/component-types/interactive/button.ts` → `hiddenWhenRead`, `disabledWhenRead`
- **Startup refusals**: `src/domain/models/app/pages/read-state-gate-validation.ts`

---

## Coverage Summary

| User Story                                                                  | Title                           | Spec Count | Status |
| --------------------------------------------------------------------------- | ------------------------------- | ---------- | ------ |
| Story: US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-INTERACTIVE-UI-LIFECYCLE | Interactive UI Lifecycle        | 16         | ⏳     |
| Story: US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-ACTION-FEEDBACK          | Action Feedback                 | 16         | ⏳     |
| Story: US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-FETCH-BUTTON             | Standalone Button Fetch Action  | 3          | ⏳     |
| Story: US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-CONFIRM-OBJECT           | Object-Form Confirm Gate        | 9          | ⏳     |
| Story: US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-SESSION-TEXT             | Session-Bound Text              | 4          | ⏳     |
| Story: US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-SESSION-IDENTITY         | Session-Bound Operator Identity | 6          | ⏳     |
| Story: US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-ACTION-EFFECTS           | Action onSuccess Effects        | 10         | ⏳     |
| Story: US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-FILL                     | Fill Action                     | 10         | ⏳     |
| Story: US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-SEEK                     | Seek Action                     | 11         | ⏳     |
| Story: US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-CLIPBOARD                | Clipboard Action                | 6          | ✅     |
| Story: US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-READ-STATE-GATE          | Button Read-State Gate          | 7          | ⏳     |
| **Total**                                                                   |                                 | **92**     |        |
