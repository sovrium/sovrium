# Data Kanban — Counts That Are True, and How Many Columns a Board Draws

> **Feature Area**: Pages - Kanban Board Component (reading)
> **Schema**: `src/domain/models/app/pages/components/component-types/data/kanban/schema.ts`
> **E2E Specs**: `specs/pages/data-components/data-kanban/counts-and-columns.spec.ts`

---

## Overview

A column's badge is the number of records of that column the reader may read (`US-PAGES-DATA-COMPONENTS-DATA-KANBAN`, `APP-PAGES-KANBAN-061`). This story says when a board may show that number at all, and how many columns it draws, so that no number on a board is a count of the cards the browser happens to hold and no column set depends on which rows came first. Decision: DEC-1761.

---

## US-PAGES-DATA-COMPONENTS-DATA-KANBAN-COUNTS-AND-COLUMNS: A board shows a count only when it is true, and draws its columns from the field

**As a** developer,
**I want to** have a board show a column's count only when it is the column's number, and draw its columns from the field it groups by rather than from the cards it holds,
**so that** a reader of a large board is never shown a wrong number or a column set that changes with whichever records were read first.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                         | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-KANBAN-062               | A board bound to a view shows no column count while it holds fewer cards than its view answers, never the count of the cards held, and shows each column's count once it holds every card         | ✅     |
| APP-PAGES-KANBAN-063               | A board grouped by a field with open values draws the first columns in the field's sort order and, past the engine's column bound, "Showing N of M columns" with M the database's distinct values | ✅     |
| APP-PAGES-KANBAN-064               | A board grouped by a field with declared options draws every option in its declared order, however many, plus the column of records with no value                                                 | ✅     |
| APP-PAGES-KANBAN-065               | A reader who may not read the field a board groups by sees the board on one undivided column holding her records, and nothing names a value of that field or how many there are                   | ✅     |
| APP-PAGES-KANBAN-066               | A board grouped by a relationship past the column bound titles each column with the related record's label and draws under it the cards that link to it                                           | ✅     |
| APP-PAGES-KANBAN-067               | The one column of a board undivided for its reader shows the database's count of the records she may read as its badge, never the cards held                                                      | ⏳     |
| APP-PAGES-KANBAN-COUNTS-REGRESSION | A dispatcher reads a board whose columns are the declared depots                                                                                                                                  | ✅     |

### A count only when it is true (`-062`)

A board whose source is not a table (a `view`, a system source, a read model) has no grouped count from the server. Its columns show their count, and their `aggregate`, only once the board holds every card its source answers; before that they show neither, because the number of cards held is not the column's number. A table-bound board's counts are the server's (`APP-PAGES-KANBAN-061`).

### How many columns a board draws (`-063`, `-064`)

- **Declared options** (a single-select, a status): every option, in its declared order, however many there are, plus the column of records with no value. The author listed them; no bound applies (`-064`).
- **Open values** (text, a relationship, a number): the engine's first columns in the order a list sorts the field (text with its capitals ignored, the same on SQLite and PostgreSQL), each titled as a card prints its value (a relationship's label, never its key, `-066`) and, past the engine's column bound, one line in the board: "Showing 50 of 312 columns", the second number counted by the database over the values the reader may read (`-063`). Columns inferred from the cards held are not drawn: on a large table their set and their order would change with whichever rows came first.

### A column field the reader may not read (`-065`, `-067`)

A reader who may not read the field a board groups by sees the board undivided: one column holding her records, its title and its cards naming nothing of that field, and no "Showing N of M columns" line. Column titles, their number and a count per column would each tell her values she may not read. The one column's badge is the number of records she may read, counted by the server (`-067`). A field a mask rule covers cannot be grouped by at all: the configuration refuses to start (`API-SECURITY-DATA-LOSS-PREVENTION-022`).

No criterion names a bound's value: the bounds are the engine's constants, never keys.

### Not in this story

- The `aggregate` of a table-bound board computed by the server over every record of its column (it is computed over the cards held, and `-062`'s rule applies to it).
- Grouped counts served for views, read models and system sources, which lets their boards show counts at any size.

### Implementation References

- **Island**: `src/presentation/islands/kanban/` (`board-counts.ts`, `board-layout.ts`, `group-records.ts`, `kanban-island.tsx`)
- **Counts read**: `src/domain/models/app/pages/data-plan/board-counts-service.ts`

---

## Coverage Summary

| User Story                                              | Title                                  | Spec Count | Status  |
| ------------------------------------------------------- | -------------------------------------- | ---------- | ------- |
| US-PAGES-DATA-COMPONENTS-DATA-KANBAN-COUNTS-AND-COLUMNS | Counts that are true, columns by field | 6          | Partial |
