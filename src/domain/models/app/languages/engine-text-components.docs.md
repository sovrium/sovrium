# Engine Text Keys for Components and Controls

> The `sovrium.` keys that rename the loading, empty and failure words of components, and the labels of dialogs, pickers, search, players and print.

Use when the person asks: "change No records found on the chart", "translate the search placeholder", "rename Load more", "reword the dialog Close button".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
languages:
  default: en
  supported: [{ code: en, locale: en-GB, label: English }]
  translations:
    en:
      sovrium.search.placeholder: Search the catalogue
      sovrium.list.loadMore: Show more products
```

## Constraints

- Write each key under `sovrium.` in the language's `translations`; an override applies to that language only. Placeholders such as `{label}` or `{page}` are filled by the engine.
- How overrides fall back, and the notices `sovrium validate` prints: **Engine Interface Text**.
- A `copyLabel` or `copiedLabel` written on a code block, and an `otherLabel` on a chart, win over these keys. The API keeps its English `message` whatever the page shows.

## Constraints on component keys

- Components loading and failing: `<component>.loading` and `<component>.loadFailed` (`kpi`, `chart`, `calendar`, `gallery`, `kanban`, `timeline`, `map`, `field`), missing-binding notices (`kpi.missingTable`, `chart.missingAxes`, `calendar.missingDateField`…), `component.refreshToRetry`, `component.configHint`, `component.readFailure.*`, `rateLimit.message`, `rateLimit.retry`, `overlay.loading`
- Empty states and lists: `chart.empty`, `gallery.empty`, `timeline.empty` (each with `…emptyHint`), `kanban.empty`, `kanban.uncategorized`, `list.loading`, `list.loadFailed`, `list.loadMore`, `gallery.loadMore`, `list.loaded`, `gallery.loaded`, `chart.other`, `chartName.<type>`
- Counts: `sharedFilter.resultCount` and `sharedFilter.resultCountOne`, the rows of a filtered grid and the cards of a board column, as a screen reader says them
- Search and palette: `search.placeholder`, `search.searching`, `search.noResultsFor`, `search.resultCount`, `search.resultCountOne`, `commandPalette.*` (with `hintNavigate`, `hintOpen`, `hintClose`)
- Comments and chat: `comments.*` (`comments.guestName`, `guestEmail`, `guestComment`, `noComments`, `sectionLabel`, `edit`, `delete`), `aiChat.*`, `presence.label`, `richText.*`, `richText.overLimit`
- Timelines: `timeline.milestone`, `timeline.criticalPath`, `timeline.summary`, `timeline.summaryOf`
- Buttons and actions: `action.completed`, `action.unavailable`, `action.unfinished`, `action.unreachable`, `action.startedInBackground`

## Constraints on control keys

- Controls: `dialog.close`, `dialog.typeToConfirm`, `toast.dismiss`, `confirmGate.*`, `recordDrawer.*`, `datePicker.*`, `dateRangePicker.*` (`dateRangePicker.preset.*`), `splitPane.*`, `recordPicker.*`, `select.*`, `select.noResults`, `picker.*`, `sidebar.*`, `sidebar.drawerClose`, `theme.toggle`, `breadcrumb.label`, `breadcrumb.more`, `checkbox.yes`, `checkbox.no`, `marquee.*`, `signaturePad.*`, `fileUpload.*` (`fileUpload.removeNamed` names a Remove button), `filePreview.*`, `tree.*`, `matrix.*`, `graph.*`, `map.*`
- Pages and docs: `page.skipToContent`, `link.opensInNewTab`, `code.copy`, `code.copied`, `docs.search`, `docs.outline`, `docs.pager.previous`, `docs.pager.next`, `docs.menu`
- Not-found and error pages: `page.notFound`, `page.notFoundTitle`, `page.serverError`, `page.serverErrorTitle` (titles name the browser tab), `page.requestId`, `page.backHome`
- Notification bell: `bell.label`, `bell.empty`, `bell.markAllRead`; a `label`, `emptyLabel` or `markAllLabel` written on the bell wins
- Import and print: `csvImport.*`, `print.*` (`print.printedOn`, `print.pageOf`, `print.truncated`, `print.cellCut`, `print.empty`), `print.notReady`
- Media players: `mediaPlayer.*` (`audio`, `video`, `play`, `pause`, `mute`, `unmute`, `position`, `positionOf`, `fullScreen`, `exitFullScreen`, `captions`)

## Prove it live

Open a page with a search box: its placeholder reads Search the catalogue.
