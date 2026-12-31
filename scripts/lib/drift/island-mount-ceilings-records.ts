/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One part of the per-island mount-cost ceilings: the islands that read, edit or file records: the data table, the record sheet, the forms and their editors, pickers, comments, the spreadsheet, signatures and the page-wide filter.
 *
 * Data only. The contract every row follows (the formula, why the values are
 * arrays, how a row is raised or lowered, the trailing reading) is the header of
 * `island-mount-ceilings.ts`, which merges the parts into `ISLAND_MOUNT_CEILINGS`
 * and refuses a key two parts both declare. A new island goes in the part its
 * surface belongs to.
 */
export const RECORD_ISLAND_CEILINGS: Readonly<Record<string, readonly number[]>> = {
  // `index` is the collision group the header of `island-mount-ceilings.ts` describes: the crud-form code-editor field
  // (CodeMirror) and two smaller directory-rooted islands, the smallest being the public
  // `ai-chat` island (`src/presentation/islands/ai-chat-island/index.tsx`). Markdown is
  // sanitized on the SERVER, so no ~148 KB sanitizer rides there, and `citation-card` and
  // `page-ai-action-panel` stay lazy.
  index: [841_000, 541_000, 61_000], // 738,455, 503,501, 54,445
  // The data-table island (`data-table-island.tsx`).
  'data-table-island': [644_000], // 622,019
  // A reviewed AI cell's Accept and Dismiss, their two requests.
  'proposal-controls': [11_000], // 6,311
  // The `openImport` button (`data-table/import-csv-dialog/open-import-island.tsx`), opening one
  // table's CSV import dialog.
  'open-import-island': [43_100], // 1,080
  // The CSV import dialog itself, its steps, its parser and its check, fetched when the
  // `openImport` button is first pressed.
  'import-dialog': [53_945], // 50,356
  // The email-export dialog (addresses, format, message); its field recipes arrive in its props.
  'open-email-export-island': [22_732], // 18,636
  // The grid's `code` cell editor — CodeMirror and its eight grammars, fetched on the first
  // double-click into a `code` column and never before. Most of the figure is the SHARED
  // code-editor-field chunk the crud-form's `code` field and the JSON/YAML config editors
  // already resolve (the `index` group's second member), which this check charges once per
  // island while the browser downloads it once — so a page holding a grid and a form pays it
  // once, not twice.
  'code-editor': [843_007], // 745,324
  'rich-text-editor': [532_007], // 510,114
  // A form's choice is the Select, its Base UI half ONE shared lazy root (`choice-select-list`),
  // as is its calendar.
  'record-drawer-island': [392_427], // 388,626
  // A record sheet's automation action, fetched when it is pressed.
  'record-drawer-automation': [19_000], // 9,888
  // The record sheet's Share dialog, fetched when a sharer opens it.
  'record-drawer-share-dialog': [18_000], // 9,628
  // The lazy chunk of `rowExpand.placement: inline`: the drawer's own body, fetched when a row
  // first opens in place.
  'inline-record': [256_147], // 252,335
  'crud-form-island': [188_975], // 184,932
  // How a form posting to an address sends itself, through the shared fetch action: an import()
  // root of the crud form loaded when such a form is sent, so a record form never pays for it.
  'endpoint-submit': [20_946], // 20,848
  // What the form opening an organisation sends, fetched when it is submitted.
  'open-organization': [14_000], // 6,188
  'form-field-island': [60_852], // 59,907
  // An address question's suggestion box, a lazy root of its own; it asks this server's
  // suggestions route, never the geocoder.
  'address-search-island': [12_000], // 3,047
  'choice-select-list': [170_000], // 154,713
  'date-text-calendar': [91_000], // 80,909
  // The UNBOUND record picker (DEC-140). It is the shared picker machinery and
  // nothing else — the candidate query, the listbox, the search hook and the
  // crud-form's chip row — so its closure is TanStack Query plus first-party
  // code, with no UI library of its own. It draws no Base UI surface, which is
  // why it sits an order of magnitude below the overlay islands (`island-mount-ceilings-primitives.ts`).
  'record-picker-island': [49_034], // 45,074
  // The request that creates a record from a picker's typed name, loaded as the create starts.
  'create-related-record': [920], // 656
  // A multiple record picker's chips and panel, Base UI's Combobox through `parts/combobox/`: an
  // import() root the record picker loads only when `multiple` is set. It shares most of its
  // chunks with `select-island`.
  'record-picker-chips': [214_028], // 189,936
  // Its class composition lives in `utils/recipes/file-upload-default-classes.ts`, so
  // tailwind-merge stays out of it. Tight on purpose: unclaimed slack is where a regression
  // hides.
  'file-upload-island': [28_160], // 24,624
  // Comment writes go through the page's write runtime; the formatting toolbar and the attached
  // files are lazy roots of their own.
  'comment-thread-island': [48_039], // 47,977
  // A comment's attached files (thumbnail, name, type and size): a `React.lazy` root of the
  // thread drawn only when a comment in it holds a file, never at mount.
  'comment-attachments': [2200], // 1,943
  // The comment box's formatting toolbar behaviour over the server-drawn toolbar: an import()
  // root of the thread loaded through `comment-formatting-loader.ts`, never at mount.
  'comment-formatting': [1770], // 1,512
  // Its thread is lazy.
  'comment-reply-sheet-island': [12_000], // 3,157
  // The bar resolves its chips, value controls and add-condition button through its own leaf
  // recipe (`filter-bar-default-classes.ts`), never the grid's whole table recipe, which would
  // bring tailwind-merge behind it: this island's small size is load-bearing against a
  // publish/subscribe race.
  'filter-bar-island': [32_000], // 25,579
  // The filter bar's conditions drawn as rows (DEC-1826, DEC-1828 A1): an import() root of
  // `filter-bar-island` fetched when the reader opens Add filter (warmed on pointer-enter or
  // focus), never at mount.
  'filter-rows-panel': [5080], // 4,823
  // The filter bar's choice of an organisation: a `React.lazy` root only a bar over a table of
  // customers draws, for staff reading those of every one.
  'organization-choice': [18_000], // 9,575
  // The list under the filter bar's choice of an organisation, fetched when the reader opens the
  // choice (warmed on pointer-enter or focus), never at mount. Nearly all of it is the form
  // record picker's list (`crud-form/record-picker-chrome.tsx`), taken whole so that no chunk
  // other pickers share is split.
  'organization-list': [45_058], // 41,074
  // Reaches the shared `formatCellValue`, and through it `currency-format`: the SSR host and
  // this island render the SAME component, and formatting on one path but not the other would
  // make `format` a silent no-op on exactly one binding mode. Held under the re-derived figure,
  // so the next accidental library fails.
  'record-field-system-island': [27_921], // 22,931
  // The grid's button without its gate (`RecordButtonCore`); most of it is the class merger the
  // spinner mark reaches, shared with most islands.
  'record-field-button-island': [41_975], // 41,934
  'page-record-system-island': [22_000], // 14,700
  // It draws its rows with `list-item-rows`, shared with `list-island`, so it grows with that
  // renderer. A search that finds nothing as typed is tried once more in the browser with a
  // tolerance for typing slips.
  'search-list-island': [24_467], // 24,447
  // The questionnaire's one-question-per-screen stepper: the step state, the per-question
  // controls and the single form submit.
  'questionnaire-island': [13_000], // 5,969
  // The two editor WRAPPERS, and the figures are the point. Each mounts a small island that then
  // `import()`s the SAME chunk the crud-form field already loads, so Tiptap and CodeMirror stay
  // on the far side of a second split point. A wrapper that imported its editor statically would
  // make every page carrying one pay it whether or not a reader ever focused the control.
  'rich-text-editor-island': [10_000], // 8,640
  'code-editor-island': [10_000], // 1,641
  'comment-count-island': [10_000], // 1,666
  // The page-wide filter channel (`islands/runtime/shared-filter-channel.ts`) that a filter bar
  // publishes to and every bound data view subscribes to. It is `import()`ed only by a view
  // bound to a filter bar, so a page without one never downloads it. Held tight rather than at
  // the formula: it is a first-party module with no dependency, and the thing to catch is a
  // recipe, a formatter or a library arriving behind it, which the 8 KB arm would absorb in
  // silence.
  'shared-filter-channel': [4500], // 3,824
  // The publisher runtime (`islands/runtime/shared-filter-publish.ts`: the `publishes` wire, the
  // page-address mirror, the late-join record), `import()`ed by an island whose publishing is
  // incidental to what it draws — the tree — only when it declares `publishes`. Held tight, like
  // `shared-filter-channel`.
  'shared-filter-publish': [4000], // 3,428
  // The spreadsheet grid (ADR-063 D2: 300 KB cap; A1: ONE lazy chunk, `sheet-engine`, imports
  // domain values, the others are UI).
  'sheet-island': [141_731], // 140,313
  'sheet-clean-up-dialog': [15_000], // 10,744
  // The find bar, the dialog and their logic, no domain code.
  'sheet-find-replace': [20_000], // 11,128
  'sheet-format-dialog': [12_000], // 3,667
  // The layout operations, carry, check and cover sweep, the find kit, and the chunk it shares
  // with the island.
  'sheet-engine': [52_000], // 43,149
  // The signature pad draws canvas strokes over React, with base-nova's button variants, the
  // input-group recipe and an inline lucide glyph chunk shared with number-input; the outlined
  // signed item is resolved server-side to keep `cn` out of the island. Tight, on the
  // `qr-code-service` precedent.
  'signature-pad-island': [13_200], // 13,151
  // The pad on a signing flow's page. Its icons go through the shared LucideGlyph: a direct
  // lucide-icon-node import would split that module into a chunk nine islands pay for.
  'signature-pad-flow-island': [26_000], // 25,697
  // A form signature field's well, Clear and the typed-name switch, its mark handed to the
  // form's own parts.
  'signature-pad-form-island': [14_200], // 14,098
}
