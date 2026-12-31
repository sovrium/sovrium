# Search

> **Feature Area**: Pages - Search (Distributed Schema Extensions)
> **API Routes**: `POST /api/tables/:tableId/search`
> **E2E Specs**: `specs/pages/search/`
> **Decision**: DEC-008 (Search as distributed schema extensions)

---

## Overview

Sovrium search is not a standalone feature domain — it extends existing schemas to add search capabilities WHERE they're used. Tables define WHAT's searchable (indexing), components define what a search shows (highlight, result display); where a query runs and when it is sent are the engine's (US-PAGES-SEARCH-001).

**Backend**: a word index kept on SQLite and PostgreSQL alike for the fields a table marks `fullTextSearch`, and a substring search over the text fields otherwise. No external dependencies (no Elasticsearch, no Algolia).

**Key principle**: Configuration lives where it's used. No top-level `app.search` config.

| Schema Extended         | Property Added                            | Purpose                               |
| ----------------------- | ----------------------------------------- | ------------------------------------- |
| `DataTableSearchSchema` | `highlight`                               | Highlight matched terms in results    |
| Kanban/Calendar         | `search` (shared `ComponentSearchSchema`) | In-component search bar               |
| `ListDisplaySchema`     | Full schema                               | Search-first result display component |

---

## US-PAGES-SEARCH-001: Search Engine Selection

**As a** developer,
**I want to** place a search box over a list and have the engine choose where it searches: in the browser when every row is already on the page, by word in the database when the table declares a word index, and by substring in the database otherwise,
**so that** search is instant on a small list and correct on a large one, without my choosing an engine or a delay.

### Configuration

```yaml
tables:
  - id: 1
    name: products
    fields:
      - { id: 1, name: name, type: single-line-text }
      - { id: 2, name: description, type: long-text, fullTextSearch: true }
pages:
  - name: product-search
    path: /products/search
    components:
      - type: list
        dataSource:
          table: products
          mode: search
          searchFields: [name, description]
          limit: 20
        children:
          - { type: text, content: $record.name }
```

Where the list searches is decided for each query:

- **In the browser** when every row the list may show is on the page (at most one page of 100 rows, read when the page is drawn). It matches `searchFields` when declared, and every text the row shows otherwise. No request is sent.
- **In the database** otherwise. The page carries the first `limit` rows, and each query is answered by the records endpoint's `q`: by word, ranked, when the table declares a `fullTextSearch` field (`searchFields` does not narrow it), and by substring otherwise. The binding's `filter` still applies.

A search box sends its query 250 ms after the last keystroke; Enter and a paste send it at once. A newer query replaces an older one, so an answer that arrives late is dropped.

Wherever it searches, the engine searches exactly first. Only when the exact search finds no record does it try again, tolerating one edit per word: one letter added, removed or replaced, or two neighbouring letters swapped, so "facure" finds « Facture » and "airtabel" finds « Airtable ». It matches whole words of the text, keeps the first two letters, corrects words of 4 to 20 letters, and only in text, long text, rich text, email and URL fields. It never corrects a word inside a quoted phrase, a query of more than four words, or, once one request has looked up 4,000 neighbouring words, the words after them. The second try looks the neighbouring words up in the table's search index rather than reading rows, so its cost follows the query, not the table. It searches the same fields, under the same read rules and the same list filter. No key and no environment variable govern it, and PostgreSQL needs no extension (DEC-1888). The records endpoint's own criteria are in US-RECORDS-API-FILTERING-SORTING-SEARCH, its cost in US-RECORDS-API-QUERY-COST.

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                        | Status |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-SEARCH-ENGINE-001        | A search list whose rows all fit on one page filters them in the browser, over every text a row shows, and sends no request                                      | ✅     |
| APP-SEARCH-ENGINE-002        | A search list over a table with a word index ships its first rows and shows, for each query, the rows the database finds by word within the binding filter       | ✅     |
| APP-SEARCH-ENGINE-003        | A search list over a large table with no word index asks the database, which finds the rows containing the typed letters                                         | ✅     |
| APP-SEARCH-ENGINE-004        | A search box sends one query for a word typed letter by letter, 250 ms after the last letter                                                                     | ✅     |
| APP-SEARCH-ENGINE-005        | A data source declaring `searchEngine` or `debounceMs`, or a search box declaring `debounceMs`, is refused, naming what the engine now does                      | ✅     |
| APP-SEARCH-ENGINE-006        | An answer to an older query that arrives late never replaces the rows of a newer one                                                                             | ✅     |
| APP-SEARCH-ENGINE-007        | A search list whose rows are all on the page, when nothing matches exactly, shows the rows one letter away from what the reader typed, without sending a request | ✅     |
| APP-SEARCH-ENGINE-008        | A search list over a large table, when nothing matches exactly, shows the row the database finds one letter away from what the reader typed                      | ✅     |
| APP-SEARCH-ENGINE-REGRESSION | A search list searches where its rows are, once per word, and keeps the newest answer                                                                            | ✅     |

### Implementation References

- **Choice**: `src/presentation/render/resolve/data-source-modes.ts` (the read that decides), `src/presentation/render/resolve/fts-search-binding.ts`
- **Island**: `src/presentation/islands/search/search-list-island.tsx`, `src/presentation/islands/search/search-server-query.ts`
- **Decision**: DEC-1624, DEC-1888 (typo tolerance)

---

## US-PAGES-SEARCH-003: Search Term Highlighting

**As a** developer,
**I want to** be told, when a data component declares a search box of its own, which component to use instead, **so that** the config is refused with the replacement named rather than silently ignored.

### Overview

A data component draws no control of its own: the search box is a `search-input` on the page publishing the query as `q` on the channel the component subscribes to. A component declaring `search` is refused at load, naming that replacement. Highlighting a matched term stays with the `list` display (`listDisplay.highlight`, US-PAGES-SEARCH-004).

### Configuration

```yaml
pages:
  - id: search-highlight
    name: search-highlight
    path: /products/highlighted
    components:
      - type: search-input
        placeholder: Search products...
        publishes: { bindTo: products, param: q }
      - type: table
        dataSource: { table: products, bindTo: products, sharedFilter: {} }
```

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                           | Status |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-SEARCH-HIGHLIGHT-001     | A table declaring its own `search` box (with `highlight`) is refused at load, naming the publishing search-input    | ✅     |
| APP-SEARCH-HIGHLIGHT-002     | A kanban declaring its own `search` box (with `highlight`) is refused at load, naming the publishing search-input   | ✅     |
| APP-SEARCH-HIGHLIGHT-003     | A calendar declaring its own `search` box (with `highlight`) is refused at load, naming the publishing search-input | ✅     |
| APP-SEARCH-HIGHLIGHT-004     | A table subscribed to a search-input publishing on its channel boots and draws the box above it                     | ✅     |
| APP-SEARCH-INLINE-REGRESSION | Regression test for the refused in-component search box and its replacement                                         | ✅     |

### Implementation References

- **Refusals**: `src/domain/models/app/pages/components/component-types/data/table/removed-keys.ts` (`table`) and `src/domain/models/app/pages/components/component-types/modules/removed-keys.ts` (every other data component)

---

## US-PAGES-SEARCH-004: List Component (Search-First Display)

**As a** developer,
**I want to** configure a list component with item templates for displaying search results,
**so that** I can build search result pages with custom layouts (not just table grids).

### Configuration

```yaml
pages:
  - id: product-search
    name: product-search
    path: /products/search-list
    components:
      # Search input publishes the query on the `product-search` channel
      - type: search-input
        publishes: { bindTo: product-search, param: q }
        props:
          id: product-search
          placeholder: Search products...

      # List displays results from the search input
      - type: list
        dataSource:
          table: products
          mode: search
          searchFields: [name, description]
          bindTo: product-search
          sharedFilter: {}
          limit: 20
        listDisplay:
          itemTemplate:
            title: '$record.name'
            subtitle: '$record.description'
            image: '$record.thumbnail'
            badge: '$record.category'
            metadata:
              - field: price
                format: currency
              - field: updatedAt
                format: relative-date
          emptyMessage: No products found
          loadMore: infinite
          highlight: true
          divider: true
```

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                  | Status |
| -------------------------- | ---------------------------------------------------------------------------------------------------------- | ------ |
| APP-SEARCH-LIST-001        | `type: 'list'` with `listDisplay` validates item template config                                           | ✅     |
| APP-SEARCH-LIST-002        | `itemTemplate` supports title, subtitle, image, badge, metadata fields                                     | ✅     |
| APP-SEARCH-LIST-003        | `loadMore: 'infinite'` and `loadMore: 'button'` both validate                                              | ✅     |
| APP-SEARCH-LIST-004        | BindTo subscribes a list to the channel a search-input publishes its query on                              | ✅     |
| APP-SEARCH-LIST-005        | `emptyMessage` validates as optional string                                                                | ✅     |
| APP-SEARCH-LIST-006        | A list searched in the browser finds a row whatever the accents and the capitals of the term or of the row | ✅     |
| APP-SEARCH-LIST-REGRESSION | Full list search workflow (input → results → highlight → load more)                                        | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/list/list-display.ts` → `ListDisplaySchema`

---

## US-PAGES-SEARCH-005: Kanban Board Search

**As a** developer,
**I want to** put a search box above a kanban board,
**so that** users can filter cards across all columns by searching.

### Configuration

```yaml
pages:
  - id: kanban-with-search
    name: kanban-with-search
    path: /tasks/board
    components:
      - type: search-input
        placeholder: Search tasks...
        publishes: { bindTo: tasks-search, param: q }
      - type: kanban
        dataSource:
          table: tasks
          bindTo: tasks-search
          sharedFilter: {}
        kanbanGroupBy:
          field: status
        card:
          children:
            - type: text
              props: { className: 'text-sm font-medium' }
              content: '$record.title'
```

### Acceptance Criteria

| Spec ID               | Criterion                                                                  | Status |
| --------------------- | -------------------------------------------------------------------------- | ------ |
| APP-SEARCH-KANBAN-001 | A search box publishing on a board's channel is drawn on the board page    | ✅     |
| APP-SEARCH-KANBAN-002 | Typing in the search box publishing on a board's channel narrows the board | ✅     |

### Implementation References

- **Control**: `src/domain/models/app/pages/components/component-types/content/search-input.ts` → `publishes`; the board subscribes with `dataSource.bindTo` + `sharedFilter`

---

## US-PAGES-SEARCH-006: Calendar Search

**As a** developer,
**I want to** put a search box above a calendar,
**so that** users can filter events by searching.

### Configuration

```yaml
pages:
  - id: calendar-with-search
    name: calendar-with-search
    path: /events/calendar
    components:
      - type: event-calendar
        dataSource:
          table: events
        dateField: startDate
        endDateField: endDate
        labelField: title
        calendarEvent:
          onEventClick:
            type: navigate
            path: /events/$record.id
            onSuccess:
              toast:
                message: Event opened
                variant: info
            onError:
              toast:
                message: Failed to open event
                variant: error
        calendarInteraction:
          onDateClick:
            type: crud
            operation: create
            table: events
            onSuccess:
              toast:
                message: Event created
                variant: success
            onError:
              toast:
                message: Failed to create event
                variant: error
```

The calendar subscribes to a search box's channel with `dataSource: { table: events, bindTo: events-search, sharedFilter: {} }`, beside a `search-input` with `publishes: { bindTo: events-search, param: q }`.

### Acceptance Criteria

| Spec ID                 | Criterion                                                                        | Status |
| ----------------------- | -------------------------------------------------------------------------------- | ------ |
| APP-SEARCH-CALENDAR-001 | A search box publishing on a calendar's channel is drawn on the calendar page    | ✅     |
| APP-SEARCH-CALENDAR-002 | Typing in the search box publishing on a calendar's channel narrows the calendar | ✅     |

### Implementation References

- **Control**: `src/domain/models/app/pages/components/component-types/content/search-input.ts` → `publishes`; the calendar subscribes with `dataSource.bindTo` + `sharedFilter`

---

## US-PAGES-SEARCH-008: Search Several Tables, Grouped by Table

**As a** developer,
**I want to** place one search box that searches the tables I name and lists what it finds below itself, grouped by table,
**so that** a reader of a help centre finds a guide and a question from one box, on the page itself.

### Configuration

```yaml
tables:
  - {
      id: 1,
      name: guides,
      labelPlural: Guides,
      fields: [{ id: 1, name: title, type: single-line-text }],
    }
  - {
      id: 2,
      name: questions,
      labelPlural: Questions,
      fields: [{ id: 1, name: question, type: single-line-text }],
    }
pages:
  - name: help
    path: /help
    components:
      - type: search-input
        scope: records
        tables: [guides, questions]
        placeholder: Search the help centre
```

A group is shown for each named table holding a match the reader may read, in the order of `tables`, headed by the table's plural label in the page's language. It lists the first five records with the total of its matches; each record reads as its title and opens its page when the app declares one. A table the reader may not read is never shown nor named. Each table matches as its own records search does. The box reads nothing at page load.

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                                                                       | Status |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-SEARCH-GROUPED-001 | A query matching records of two tables shows one list below the box, grouped by table in the declared order, each group headed by the table's label                             | ✅     |
| APP-SEARCH-GROUPED-002 | A table the reader may not read contributes no group, and neither the page nor any answer names it                                                                              | ✅     |
| APP-SEARCH-GROUPED-003 | A query that matches nothing shows one empty state for the whole box, announced, and no group                                                                                   | ✅     |
| APP-SEARCH-GROUPED-004 | Choosing a record opens that record's page                                                                                                                                      | ✅     |
| APP-SEARCH-GROUPED-005 | On a page in another language, the group headings and the status read in that language, and each group is named for assistive technology                                        | ✅     |
| APP-SEARCH-GROUPED-006 | A records box without tables, or naming a table the app does not declare, is refused at load, naming what is missing                                                            | ✅     |
| APP-SEARCH-GROUPED-007 | Opening the page sends no search and draws no group                                                                                                                             | ✅     |
| APP-SEARCH-GROUPED-008 | A table the reader may read only through a password she typed on the site gets its group, as the search answers her                                                             | ✅     |
| APP-SEARCH-GROUPED-009 | A search answered busy or refused for its rate keeps the last groups with a notice and Retry, a failed one says the records could not be loaded, and none shows the empty state | ✅     |
| API-SEARCH-RECORDS-001 | Each group lists the first five matching records and the true total the reader may read, the groups in the order asked                                                          | ✅     |
| API-SEARCH-RECORDS-002 | A query over 200 characters or more than ten tables is refused with 400; a one-letter query answers no group; an unknown table answers as a hidden one                          | ✅     |

### Implementation References

- **Control**: `src/domain/models/app/pages/components/component-types/content/search-input.ts` → `scope: records`, `tables`
- **Wire**: `src/domain/models/api/search/record-search.ts`
- **Route**: `src/presentation/api/search/` (beside `page-search-routes.ts`)
- **Island**: `src/presentation/islands/search/page-search-island.tsx`
- **Decision**: DEC-1889
