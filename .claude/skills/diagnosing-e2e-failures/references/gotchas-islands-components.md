# Gotchas: islands, components, payload budgets, canvas boards

Traps in the browser runtime, islands, component renderers and their payload ceilings. Each entry
gives the symptom, the cause and what to do. Search for the words in your failure (a component, a
gate name, an error string), then check the file an entry names before acting: the code moves on.

**Contents:** A control that does nothing, or stays disabled · Values lost or wrong at mount ·
Drawers, dialogs and popups · Grids, rows and drag · Payload ceilings and shared modules · Texts,
dates and references · Styles and charts · Server reads and forms · Generated console and docs assets

## A control that does nothing, or stays disabled

- **A button stays disabled for ever.** `renderActionButton` waits for `client.js`, which the page may not ship. A button driven by an inline script uses `renderPlainButton`.
- **An island's event, or a filter another control publishes, does nothing.** The page has no `client.js`. `page-interactivity.ts` decides which pages ship it; add the missing shape there.
- **A control is dead in the tab open on arrival.** The tabs island copied its `data-*-ready` mark, so the runtime skips it. Add the mark to `runtime-ready-marks.ts`.
- **A form inside a drawer, popover or tab submits as a plain page load.** It was injected after the islands mounted. Call `mountNestedIslands` on the injected markup. An update form also needs `submitInPlace`.
- **Focus falls to the page after pressing a button.** It is disabled while data reloads, and browsers drop focus from a disabled control. Keep the pressed control and restore focus when loading ends (`record-drawer-action-focus.ts`).
- **Something drawn outside `<main id="main-content">` stays stale after in-app navigation**, which swaps only that region. Make `page-partial.ts` decline, and add its selector to `OUTSIDE_REGION_CHROME` (`spa-nav-click.ts`).

## Values lost or wrong at mount

- **An update form shows a wrong first value although `_record` is right.** The server-drawn input's value wins at mount. Encode it in `skeletonValueText`.
- **An island cannot read its own server HTML.** React clears the host first. Capture it in `capturePreMountInput` (`runtime/pre-mount-input.ts`). Never draw closed tabs hidden: only the open panel may be in the page.
- **A choice made just after load is lost.** The server-drawn control is clickable before the lazy island replaces it. Follow `change` events on the host (`useHostChoice`). A Base UI radio needs `nativeButton`, or `getByLabel` matches twice.
- **An attribute the island sets is missing on `.first()`.** The island renders inside its server-drawn host, which matches first. Set the attribute on the host too.
- **A Base UI Select shows its placeholder for a real empty choice.** A value of `''` means none. Map it with `itemToStringValue`.
- **A value written under `props` vanishes after a schema field of the same name is wired.** The builder overwrote it with `undefined`. Spread the field only when it is defined (`type-specific-props-builder.ts`).

## Drawers, dialogs and popups

- **`?record=<id>` opens a second drawer on the wrong record.** Every drawer bound to a table answers it. A drawer reached only from another one must carry `_relatedRowTargetOnly`.
- **A Base UI popup covers its trigger, locks scrolling or lengthens the page.** Override its defaults with `alignItemWithTrigger={false}`, `align="start"`, `modal={false}` and `positionMethod="fixed"`.
- **A popup opened inside a modal `<dialog>` is drawn behind it and cannot be clicked.** Pass `container={modalPortalContainer}` to its Portal.

## Grids, rows and drag

- **A row's open menu closes when the grid reloads.** A cell renderer built on each render is a new component type, so React remounts it. Use one module-level component and read its config from `column.columnDef.meta`.
- **A drag with a distance threshold drops where it started.** dnd-kit swallows the move that starts the drag. Replay it, as `kanban-mouse-sensor.ts` does.
- **A fast drag, or an arrow key then Space, drops at the origin.** dnd-kit's `event.over` lags behind. Delay the drop in `cancelDrop`, as the kanban board does, not the move.
- **Keyboard navigation or range selection dies after adding a handler to the grid's `<table>`.** A prop after the `gridAttributes(…)` spread replaces the grid's own. Put it before the spread, or call both.
- **Clicking a control in a grid row also opens the row.** Each control stops its own click with `stopClickPropagation` (`cell-click.ts`), on its own cell.
- **A `layout: 'fill'` table scrolls the page instead of itself.** Every box from the bounded parent to the rows needs `flex-1` and `min-h-0`. In specs, wait for `tbody tr[data-row-id]`: `tbody tr` matches the loading skeleton.
- **A single-select sorts alphabetically instead of by option order.** The records list does so on purpose. A caller needing the declared order passes `sortByOptionOrder: true`.
- **No Load more button on a `list` over `dataSource.system`.** With `children` as row template the server draws the rows once. Paging needs `listDisplay.itemTemplate`. `limit` goes in `system.query`; a `record-field`'s `format` is top-level, not in `props`.

## Payload ceilings and shared modules

- **`NO CEILING for lazy island`.** Every `import()` in an island is budgeted. Add its row in the matching `scripts/lib/drift/island-mount-ceilings*.ts`. Toast from an island through `islands/runtime/toast.ts`; the core runtime's toast makes other islands grow.
- **`Performance Budget Drift`, or several budgets at once, fail on a few bytes.** The core runtime loads on every page, and `cell-value-format.ts` and `substitute-record-vars.ts` are shared by many islands. Prefer CSS (`has-[:checked]`) or a value computed on the server, put new formatting where it is called, and measure the base commit first.
- **A small behaviour at mount pushes an island over its ceiling.** Mark the server-drawn control and fill it in `pre-mount-input.ts`, which runs before the island takes over.
- **Translating an island pushes it over its ceiling.** Send every word already resolved by the server and remove the English fallbacks. The island gets smaller.
- **An island you did not touch grows past its ceiling.** A module a second island imports becomes a shared chunk with every export used. Keep shared strings and helpers in small modules. Compare `check-island-payload-budget.ts --table` with the base commit.
- **Importing `condition-operators.ts` in an island brings all of Effect Schema.** Import `condition-match-service.ts`.
- **Browser code needed by both render and islands** goes in `src/presentation/design/`, where functional lint applies: use void DOM methods (`setAttribute`, `append`, `replaceChildren`).
- **An inline script cannot import**, so a rule shared with an island is copied into it. Test the copy by running it (`new Function`) against the real function; searching for a constant proves nothing.
- **`app-layer.test.ts` fails its lazy-load check after a render change.** Something the page renderer reaches imports `better-auth`, even through a shared constant. Put the constant in a module that imports nothing of Better Auth.

## Texts, dates and references

- **A date and time differ by " at " versus ", " between server and browser.** Bun and Chromium ship different ICU data. Format date and time apart, and send the server's joiner to the island (`dateTimeGlueOf`).
- **A page prints `$t:some.key`.** `$t:` is resolved only when it starts the string and is all of it, and `rawProps` and `component.children` are never translated, only `elementProps` is. Call `resolveChildTranslation` before the value reaches the island's props.
- **A page title prints `$app.name` only when translated.** Titles are translated after the page's references are filled. Resolve the reference in `buildHeadReferences`.
- **`$session.*` text is missing from fetched HTML.** The browser fills it, the server sends a placeholder. Assert it in a page, not on a raw request.
- **A translated word is found in the HTML of a page in another language.** `data-translations` ships every language. Assert on visible text, never on the word's absence from the HTML.
- **`getByText` matches a visible line twice.** A hidden status repeats it. Name one of the two differently, or scope the locator.

## Styles and charts

- **Chart tick labels are black in dark mode, or `.recharts-xAxis text` finds nothing.** recharts 3 draws labels in another layer, `.recharts-xAxis-tick-labels`. Set `fill` on the text, and select that class.
- **`svg rect` finds a hidden rectangle first.** recharts starts each chart with a clip path. Address bars with `rect[data-bar-key]`. Bars are grouped by series, so `nth()` counts by series.
- **An author's `focus-visible:outline-2` draws nothing.** Tailwind's `outline-none` sets a variable every outline utility reads. In engine rules, write `outline: none` in plain CSS.
- **A dark-mode colour check reads the light value.** The control was read mid-transition. Use `setDarkMode` (`specs/design-system/fixtures/theme.ts`), which waits until `document.getAnimations()` holds no running `CSSTransition`. One transition can start another, so a single wait is not enough.
- **`design.components` classes miss a component the engine rewrote**, such as a `formRef` form drawn as `customHTML`. Look the design up by `authoredType ?? type`.
- **`CssAttributionError: non-identifier spread`.** The stylesheet build reads `COMPONENT_REGISTRY` without running it. Wrap each registry value, never a whole object in a call.

## Server reads and forms

- **Rows a page draws on the server go through `readRowsForCaller`**, and field lists through `readableFieldsOf` or `writableFieldsOf`. Never add a check per component.
- **A public form disappears for visitors.** A form that declares `access` writes with its own authority, so a gate on the table's create permission must spare it (`page-crud-gating.tsx`).
- **A component drawn from a system read shows `table "undefined" not found`.** A later pass still sees its `dataSource`. Remove `dataSource` from the node once resolved, before `resolvePageDataSources`, as `graph-resolver.ts` does.
- **`$record.` is filled on one kind of page and not another.** A record is bound by a component's `dataSource`, by the page's, and by a collection page (`src/presentation/render/resolve/`, `src/presentation/render/page/`). Check each one.
- **A page shows `Component not found: "[object Object]"`.** Code took a field named `component` for a reference. Test with `isComponentReferenceNode`, and do not name a new field `component`, `type`, `children` or `props`.
- **Code reading a page's last component finds a `command` node.** The engine appends the command palette. Skip overlays.
- **An edit form posted without JavaScript overwrites fields.** A native post sends every control, untouched ones empty and a record picker as its search text. Normalise in `form-update-fields.ts`.
- **Multi-line text comes back with CRLF from a form posted without JavaScript.** Browsers send it so. Normalise to LF.
- **A new form that saves link lists removes links added meanwhile.** Keep the ids as loaded and leave an unchanged list out. Compare with `same-id-set.ts`.

## Generated console and docs assets

- **A console edit under `src/admin/` changes nothing in the browser or a spec.** The server uses a generated preset. Run `bun run build:admin-preset`.
- **`console-prototype-boards.test.ts` goes red after a renderer change.** The committed console boards must be redrawn. Run `bun run design:console` and commit.
- **`sovrium docs --full` exits 1 with `EmptyDocsDirectiveError`.** `sovrium:options` names an array schema. Name the element schema.
- **The full unit run fails after adding a key named `'sovrium.x'`.** A test reads every such literal as a PostgreSQL setting. Name it `sovrium-x`.
- **`boundaries/dependencies` refuses one feature's domain module importing another's.** Put what they share at the root of `src/domain/models/app/` or in a kernel topic, or pass a function in from application.
