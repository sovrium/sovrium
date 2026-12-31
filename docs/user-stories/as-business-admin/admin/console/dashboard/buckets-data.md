# US-ADMIN-CONSOLE-DASHBOARD-BUCKETS-DATA: Data-tab Fichiers page (full-width file browser)

> **Feature Area**: Native Admin Dashboard — Data console (operational bucket files)
> **Schemas** (presentation-layer, over the admin file-list read):
>
> - API reference — `src/domain/models/api/admin/buckets/files.ts` (`bucketFilesResponseSchema`)
> - Infrastructure reference — `src/presentation/api/admin/buckets-routes.ts` (`GET /api/admin/buckets/:bucketName/files`)
> - Config reference — `src/admin/config/pages/data/buckets.ts` (the file-browser surface: `/buckets` and `/buckets/:bucket`)
>
> **API Routes**: consumes `GET /api/admin/buckets/:bucketName/files`
> **E2E Specs**: `specs/admin/console/dashboard/buckets-data.spec.ts`
> **Status**: `[x]` Complete
> **Related**: `US-ADMIN-CONSOLE-DASHBOARD-DATA-NAV` (the Fichiers sidebar destination + auto-expanding disclosure), `US-ADMIN-BUCKETS-FILES` (the file-list API contract this page consumes)

---

## Overview

The Fichiers surface in the pure operational data console is the **global Data-tab Fichiers page** at `/_admin/files` — a Google-Drive / Proton-Drive-style file browser over the admin file-list API. It is operational record DATA (read/browse), not config editing.

The sidebar's auto-expanded Fichiers disclosure is the authoritative bucket list (`US-ADMIN-CONSOLE-DASHBOARD-DATA-NAV`), so the page holds no picker rail of its own:

- a bare `/_admin/files` **302-redirects** to the FIRST bucket's file browser (`/_admin/files/{first}`), and the selected bucket's `admin-bucket-files` island mounts **full-width** — no left rail, no "Choisir un élément" pick prompt;
- bucket selection happens in the SIDEBAR (the Fichiers disclosure's child links, `data-nav-files-{name}`).

Files is a destination only where the app declares at least one bucket (`app.buckets`); an app declaring none has no Files row and its address answers 404 — the built-in **system** bucket alone (uploads land there regardless of config) does not make the destination appear. Where it does appear, the browser lists the built-in **system** bucket FIRST (the same projection the `/api/admin/buckets` index uses), so the bare page **never** renders a whole-page empty state — the redirect always fires.

The file browser reads one endpoint, `GET /api/admin/buckets/:bucketName/files`.

### Vision alignment (VISION.md)

A self-hosted, configuration-driven platform stores its operators' files in storage buckets. An operator must be able to browse those files through a first-class file browser — never the storage console directly. Surfacing it one click away in the Data tab (and landing straight in the system bucket) keeps the operational spine coherent with the records and submissions surfaces.

---

## US-ADMIN-CONSOLE-DASHBOARD-BUCKETS-DATA: Browse a bucket's files in a full-width file browser reached from the Data tab

**As a** Sovrium admin, **I want to** open the global Data-tab Fichiers page (landing on the first bucket's full-width file browser), pick another bucket from the sidebar, and browse its files, **so that** I can inspect my application's stored files from one operational surface in the data console that reuses the file-list backend — without touching app configuration.

### Behavior contract

| Concern    | Contract                                                                                                                                                                                                         |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Redirect   | A bare `/_admin/files` 302-redirects to the first bucket's file browser (`/_admin/files/{first}`, which is always the built-in `system` bucket), mounted full-width (no in-pane rail)                            |
| Selection  | Selecting a bucket from the SIDEBAR disclosure child (`data-nav-files-{name}`) mounts the `admin-bucket-files` island scoped to it full-width; the child link is active                                          |
| File list  | The browser loads files from `GET /api/admin/buckets/:bucketName/files` into the `region "Explorateur de fichiers"`                                                                                              |
| No empty   | On an app declaring a bucket the browser also offers the built-in `system` bucket, first, so the bare page never renders a whole-page empty state — the redirect always fires                                    |
| Breadcrumb | The selected bucket page breadcrumb reads {brand-home} / Fichiers / {bucket}                                                                                                                                     |
| Rules      | Under the upload control, a declared bucket states the rules it declares (public, accepted types, size cap), read from its row of `GET /api/admin/buckets`; a bucket declaring none, and `system`, shows no line |

### Acceptance Criteria

**Global Data-tab Fichiers page (`/_admin/files`)** — the file browser reached from the top-level **Data tab**. A bare `/_admin/files` 302-redirects to the first bucket's file browser (mounted full-width); the authoritative bucket list is the sidebar's auto-expanded Fichiers disclosure, not a second in-pane rail.

| Spec ID                                              | Criterion                                                                                                                                                                                                                                                                                                                                                                                      | Status |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-001                | A bare `/_admin/files` 302-redirects to the file browser of the first bucket (the built-in `system` bucket, always listed first), `/_admin/files/system`, and mounts the `region "Explorateur de fichiers"` full-width: no in-pane `navigation "Compartiments"` rail, no `region "Choisir un élément"` prompt; the `data-nav-files` sidebar row is active                                      | ✅     |
| ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-002                | Selecting a bucket from the SIDEBAR disclosure child link (`data-nav-files-{name}`) mounts the `admin-bucket-files` island scoped to it (over `GET /api/admin/buckets/:bucketName/files`) full-width and marks the selected child link active (`aria-current="page"`); no in-pane rail exists                                                                                                  | ✅     |
| ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-003                | The selected bucket page breadcrumb reads {brand-home} / Fichiers / {bucket}                                                                                                                                                                                                                                                                                                                   | ✅     |
| ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-004                | The file list follows its files: it owns no scroller of its own, scrolling the page around it brings the last file of an overflowing bucket whole into view, and the upload control above it stays on screen at rest. Measured against a bucket holding more files than fit: on a short list every reading is true for free                                                                    | ✅     |
| ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-005                | The column header stays on screen, uncovered, while the page scrolls the files under it. The rows' travel is asserted FIRST: a header that did not move because nothing moved is the null reading this would otherwise mistake for the feature. A header pinned only to a grid's own scroller leaves with the rows once the list flows in its page                                             | ✅     |
| ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-006                | A declared bucket page shows two usage figures side by side: "This bucket", the bytes that bucket holds, and "All buckets", the instance total the deployment-wide storage cap is measured against. With 200 KB in `documents` and 50 KB in `photos`, `documents` reads 200 KB beside 250 KB and `photos` reads 50 KB beside the same 250 KB                                                   | ✅     |
| ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-007                | The upload says what the bucket takes before the operator tries, in words: its file types (“PNG, JPEG, PDF”) and its size cap (“10 MB”) beside « Upload files » in the search row, never a MIME type nor “up to 1 file”; a bucket declaring no rule states none                                                                                                                                | ✅     |
| ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-008                | The file browser switches between a list and a grid of cards (“Layout” tabs, List first, then Grid); in the grid an image file shows its thumbnail and every card is named by its file                                                                                                                                                                                                         | ✅     |
| ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-009                | The Files list in the sidebar and the breadcrumb on a bucket's page name the bucket by its name made readable (`quote-documents` reads "Quote documents", `system` reads "System"), never by its identifier, since a bucket declares no label; the link and the address keep the identifier. `GET /api/admin/buckets` carries that name as each item's `label`                                 | ✅     |
| ADMIN-DASHBOARD-BUCKETS-DATA-RULES-001               | A declared bucket that is public says so once, with a Public badge on its rules line, never as MIME types or a byte count. Its upload is « Upload files » in the search row; a file over the bucket's 10 MB cap is refused in a message naming the file and saying it is too large, a file of a type the bucket does not take is refused in a message naming the file, and neither is uploaded | ✅     |
| ADMIN-DASHBOARD-BUCKETS-DATA-RULES-002               | Each rule appears only when the bucket declares it: a private bucket declaring only a 2 MB cap shows no rules line; a 3 MB file is refused in a message naming it and saying it is too large, and a 40 KB file is uploaded and listed                                                                                                                                                          | ✅     |
| ADMIN-DASHBOARD-BUCKETS-DATA-RULES-003               | A private bucket declaring no rule, and the built-in system bucket, show no rules line at all: no empty strip and no placeholder. The absence is read after the page has loaded its data, beside a bucket on the same server where the line does render                                                                                                                                        | ✅     |
| ADMIN-DASHBOARD-BUCKETS-DATA-RULES-004               | The rules follow the operator's language: in French the badge reads Public, the upload reads « Envoyer des fichiers », and a file over the cap is refused in French (« trop volumineux »), not in English; the line states no rule in either language                                                                                                                                          | ✅     |
| ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-REGRESSION         | A bare page redirects to the system bucket file browser full-width, the breadcrumb resolves, a sidebar-disclosure child re-selects the file browser, then a file-row `download`-mode config action fires a native download to the public buckets API. It closes on the fill geometry once the bucket holds more files than fit                                                                 | ✅     |
| ADMIN-DASHBOARD-BUCKETS-DATA-SYSTEM-ACTION-001       | A file-row Télécharger gesture is a config `fetch` action with `mode: download` to the PUBLIC `/api/buckets/:bucketName/files/:key`: a native browser download, not a `fetch()`+toast. The row's Type cell names a common type in a reader's words (`application/pdf` reads `PDF`, `image/png` reads `PNG image`, in French `Image PNG`) and prints any other type as stored                   | ✅     |
| ADMIN-DASHBOARD-BUCKETS-DATA-SYSTEM-ACTION-002       | The download action targets the PUBLIC `/api/buckets/*` namespace, proving the `fetch` action `url` reaches the public buckets API, not only `/api/admin/*` (arbitrary target path)                                                                                                                                                                                                            | ✅     |
| ADMIN-DASHBOARD-BUCKETS-DATA-FILE-BROWSER-001        | The file table is a config `table` bound to `dataSource.system` over `GET /api/admin/buckets/:bucketName/files`: it fetches that endpoint (never `/api/tables/*`) and renders one row per stored file from the `{ items, totalBytes }` envelope (`filename` / type / size / modified columns)                                                                                                  | ✅     |
| ADMIN-DASHBOARD-BUCKETS-DATA-FILE-BROWSER-002        | Each file row carries a per-row download control via the table `actions` column, a `mode: download` `fetch` action to the PUBLIC `/api/buckets/:bucketName/files/:key`: browse + download from a single config surface                                                                                                                                                                         | ✅     |
| ADMIN-DASHBOARD-BUCKETS-DATA-FILE-BROWSER-003        | The storage quota indicator is a config `kpi` bound to `dataSource.system` over `GET /api/admin/buckets/overview`, reading the pre-computed `totals.totalBytes` scalar via `valuePath`                                                                                                                                                                                                         | ✅     |
| ADMIN-DASHBOARD-BUCKETS-DATA-FILE-BROWSER-004        | The system-source file table is read-only: it exposes NO record-write affordances (no create button, no CSV import, no inline edit).                                                                                                                                                                                                                                                           | ✅     |
| ADMIN-DASHBOARD-BUCKETS-DATA-FILE-BROWSER-REGRESSION | An admin opens a config-expressed bucket file browser (system-source `table` + quota `kpi`), sees the file rows + quota, downloads a file via the row action, and finds no write affordances — one workflow                                                                                                                                                                                    | [ ]    |
| ADMIN-DASHBOARD-BUCKETS-DATA-SEARCH-001              | The File browser toolbar RENDERS a search box (`searchbox "Search files"`) and typing in it narrows the file list                                                                                                                                                                                                                                                                              | ✅     |
| ADMIN-DASHBOARD-BUCKETS-DATA-SEARCH-002              | The box finds a file lying BEYOND the 25-row page the grid holds, the needle proven both surrounded-by-loaded-rows and unreachable before typing                                                                                                                                                                                                                                               | ✅     |
| ADMIN-DASHBOARD-BUCKETS-DATA-SEARCH-003              | A term matching no file renders `No file matches “{query}”` with the `{query}` token resolved to the operator's own words: an unresolved placeholder would show them the configuration instead of an answer                                                                                                                                                                                    | ✅     |
| ADMIN-DASHBOARD-BUCKETS-DATA-SEARCH-004              | The search box stops at the 200 characters a console search accepts, so a pasted line never turns the file list into an error                                                                                                                                                                                                                                                                  | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                                    | Spec file                                            |
| -------------------------------------------------------------------------------- | ---------------------------------------------------- |
| ADMIN-DASHBOARD-BUCKETS-DATA-PAGE-001 .. -009 + -PAGE-REGRESSION                 | `specs/admin/console/dashboard/buckets-data.spec.ts` |
| ADMIN-DASHBOARD-BUCKETS-DATA-SYSTEM-ACTION-001 .. -002                           | `specs/admin/console/dashboard/buckets-data.spec.ts` |
| ADMIN-DASHBOARD-BUCKETS-DATA-FILE-BROWSER-001 .. -004 + -FILE-BROWSER-REGRESSION | `specs/admin/console/dashboard/buckets-data.spec.ts` |
| ADMIN-DASHBOARD-BUCKETS-DATA-SEARCH-001 .. -003                                  | `specs/admin/console/dashboard/buckets-data.spec.ts` |
| ADMIN-DASHBOARD-BUCKETS-DATA-RULES-001 .. -004                                   | `specs/admin/console/dashboard/buckets-data.spec.ts` |

### Implementation References

- **API Schema (files)**: `src/domain/models/api/admin/buckets/files.ts`
- **Infrastructure (file list)**: `src/presentation/api/admin/buckets-routes.ts` (`handleListBucketFiles`)
- **Config (global Data-tab page)**: `src/admin/config/pages/data/buckets.ts` (`/buckets` — the picker; `/buckets/:bucket` — that bucket's file browser)
- **Config schemas the page composes**:
  - `src/domain/models/app/pages/components/system-source.ts` (`SystemSourceSchema`) — the file table's rows binding
  - `src/domain/models/app/pages/components/component-types/data/table/columns.ts` (`ActionColumnSchema`) — the per-row download control column
  - `src/domain/models/app/pages/components/action.ts` (`FetchActionSchema`, `mode: download`) — the per-file download gesture
  - `src/domain/models/app/pages/components/component-types/data/kpi/data-source.ts` (`KpiSystemSourceSchema`) — the quota tile binding
- **E2E Spec**: `specs/admin/console/dashboard/buckets-data.spec.ts`

---

## Config expression — the file browser composed from existing components

**No dedicated component type.** The page (file table, per-file download, storage quota) is composed from generic components:

- the **file table** is a `table` bound to `dataSource.system` over `GET /api/admin/buckets/:bucketName/files`, normalizing the `{ items, totalBytes }` envelope (`rowsKey: items`, `idKey: key`) — `app.tables` cross-validation is skipped because the columns describe the endpoint shape, not a declared table;
- the **per-file download** is the table `actions` column carrying the `mode: download` `fetch` action to the PUBLIC `/api/buckets/:bucketName/files/:key` (the `-SYSTEM-ACTION-*` criteria);
- the **storage quota** is a `kpi` bound to `dataSource.system` over `GET /api/admin/buckets/overview`, reading the pre-computed `totals.totalBytes` scalar via `valuePath`.

Only file-specific _rendering_ niceties remain interpreter concerns (human byte formatting, the `mimeType` family label, the type-filter pill) — none of these is a config-shape gap that would justify a dedicated `file-browser` component type, so none is introduced. The filename search is composed beside the table, the way the console installs the library's `block/data-table-toolbar`: a `search-input` publishes its text on a named channel (`publishes: { bindTo: files-filter, param: q }`), and the table listens on that channel through `dataSource.system.bindTo: files-filter` with an empty `sharedFilter: {}`, so the query reaches the server-driven listing as `q`. Column-header sort needs no key — a sortable column header asks the endpoint for its order directly. The optional mimeType pre-filter maps onto a static `system.query`.

```yaml
# A bucket file browser expressed entirely in Sovrium config — no bespoke island.
pages:
  - id: files
    path: /files
    components:
      # Storage-quota indicator (CAP-1 KPI system source).
      - type: kpi
        label: Stockage utilisé
        dataSource:
          system:
            endpoint: /api/admin/buckets/overview
            valuePath: totals.totalBytes
      # Filename search, composed beside the table: publishes its text as `q`.
      - type: search-input
        placeholder: Rechercher un fichier
        publishes: { bindTo: files-filter, param: q }
      # File table (table system source) + per-row download.
      - type: table
        dataSource:
          system:
            endpoint: /api/admin/buckets/system/files
            rowsKey: items # default
            idKey: key # the storage key is each file row's id
            bindTo: files-filter # listens to the search box's channel
            sharedFilter: {}
        columns:
          - { field: filename, label: Fichier }
          - { field: mimeType, label: Type }
          - { field: size, label: Taille, align: right, format: compact }
          - { field: createdAt, label: Modifié, format: short-date }
          - type: actions
            label: ''
            actions:
              - label: Télécharger
                icon: download
                action:
                  type: fetch
                  mode: download
                  url: /api/buckets/system/files/$record.key
                  filename: $record.filename
        emptyMessage: Aucun fichier
```

---

### The upload in the search row

The bucket page's upload is « Upload files » at the end of the search row (a compact `file-upload`). A compact upload draws its trigger alone: a file the bucket's size cap refuses is a message naming it (« File "releves-2025.pdf" is too large — size limit is 10.0MB »), and a file of a type the bucket does not take is the upload's own failure message, naming the file but not the reason (« Couldn’t upload notes-chantier.txt. »).

Before the operator tries, the page says in words which types the bucket takes and its cap (PNG, not `image/png`; 10 MB, not 10485760), beside the trigger (`-PAGE-007`).

## Out of scope

- The file-list API contract itself (cursor pagination, sort, mimeType filter, audit emit) — `US-ADMIN-BUCKETS-FILES` (`specs/admin/buckets/files.spec.ts`). This US consumes the endpoint; it does not assert its contract.
- The bucket index + aggregate chart surfaces — `US-ADMIN-BUCKETS-LIST` / `US-ADMIN-BUCKETS-OVERVIEW`.

## Dependencies

- **`US-ADMIN-CONSOLE-DASHBOARD-DATA-NAV`** — the Fichiers sidebar destination + auto-expanding disclosure that drives the redirect target + bucket selection.
- **`US-ADMIN-DASHBOARD-SHELL`** — the file browser renders inside the shell.
- **`US-ADMIN-BUCKETS-FILES`** — the file-list API (`GET /api/admin/buckets/:bucketName/files`) the browser consumes.

## Implementation Notes

- The redirect target is the built-in `system` bucket, which the `/api/admin/buckets` index always lists first (mirroring the `/api/admin/buckets` index projection) — so the page never opens empty and the redirect always fires.
- Selection is a URL path segment, so it is URL-derived — back/forward + the SPA content swap + the sidebar's active-row highlight compose for free, no separate client state.
