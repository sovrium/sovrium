/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import calendarBody from '@/domain/models/app/pages/components/component-types/data/calendar/calendar.docs.md' with { type: 'file' }
import chartBody from '@/domain/models/app/pages/components/component-types/data/chart/chart.docs.md' with { type: 'file' }
import galleryBody from '@/domain/models/app/pages/components/component-types/data/gallery/gallery.docs.md' with { type: 'file' }
import graphBody from '@/domain/models/app/pages/components/component-types/data/graph/graph.docs.md' with { type: 'file' }
import kanbanBody from '@/domain/models/app/pages/components/component-types/data/kanban/kanban.docs.md' with { type: 'file' }
import kpiBody from '@/domain/models/app/pages/components/component-types/data/kpi/kpi.docs.md' with { type: 'file' }
import listMineBody from '@/domain/models/app/pages/components/component-types/data/list/list-mine.docs.md' with { type: 'file' }
import dataListBody from '@/domain/models/app/pages/components/component-types/data/list/list.docs.md' with { type: 'file' }
import mapBody from '@/domain/models/app/pages/components/component-types/data/map/map.docs.md' with { type: 'file' }
import matrixBody from '@/domain/models/app/pages/components/component-types/data/matrix/matrix.docs.md' with { type: 'file' }
import spreadsheetBody from '@/domain/models/app/pages/components/component-types/data/spreadsheet/spreadsheet.docs.md' with { type: 'file' }
import gridEditingBody from '@/domain/models/app/pages/components/component-types/data/table/grid-editing.docs.md' with { type: 'file' }
import tableActionsBody from '@/domain/models/app/pages/components/component-types/data/table/table-actions.docs.md' with { type: 'file' }
import tableFormAnswersBody from '@/domain/models/app/pages/components/component-types/data/table/table-form-answers.docs.md' with { type: 'file' }
import tableRowExpandBody from '@/domain/models/app/pages/components/component-types/data/table/table-row-expand.docs.md' with { type: 'file' }
import dataTableBody from '@/domain/models/app/pages/components/component-types/data/table/table.docs.md' with { type: 'file' }
import treeBody from '@/domain/models/app/pages/components/component-types/data/tree/tree.docs.md' with { type: 'file' }
import { componentType } from './component-directives'
import { formArticles } from './data-components-forms'
import { defineArticle, defineSection } from './define'

/**
 * Data Components — the section manifest.
 *
 * Every `body` is imported `with { type: 'file' }`, so the value is a PATH and
 * the prose is never loaded until something reads it.
 *
 * `documents` is positional: its Nth entry is what the fragment's Nth
 * `sovrium:options` directive expands. Most sections fill it with imported
 * schemas, so deleting one fails `tsc` here. A component type cannot be
 * imported — it is a field bag rather than an exported schema — so its entry is
 * {@link componentType}, which throws on a name the catalogue does not hold.
 * `docs-structure.test.ts` asserts the round trip over all ninety names.
 */
export const section = defineSection({
  slug: 'data-components',
  title: 'Data Components',
  order: 3400,
  tab: 'pages',
  articles: [
    defineArticle({
      slug: 'data-components',
      title: 'Tables & Filter Bars',
      description:
        'The data grid, with columns, formats, grouping, summaries and paging, plus the filter-bar that narrows it and everything listening on the same channel.',
      keywords: ['sovrium', 'data table', 'columns', 'selection', 'bulkActions', 'summary'],
      order: 3400,
      sidebarLabel: 'Tables & Filters',
      body: dataTableBody,
      documents: [componentType('table'), componentType('filter-bar')],
      stories: [
        'US-DESIGN-SYSTEM-COMPONENT-TYPES-DATA-FILTER-BAR',
        'US-PAGES-DATA-COMPONENTS-COLUMN-FORMAT-BYTES',
        'US-PAGES-DATA-COMPONENTS-COLUMN-FORMAT-DURATION',
        'US-PAGES-DATA-COMPONENTS-DATA-TABLE-001',
        'US-PAGES-DATA-COMPONENTS-DATA-TABLE-003',
        'US-PAGES-DATA-COMPONENTS-DATA-TABLE-AI-STATUS',
        'US-PAGES-DATA-COMPONENTS-DATA-TABLE-COLUMN-PRESENTATION',
        'US-PAGES-DATA-COMPONENTS-DATA-TABLE-COMPOSED-TOOLBAR',
        'US-PAGES-DATA-COMPONENTS-DATA-TABLE-DISPLAY-CONFIG',
        'US-PAGES-DATA-COMPONENTS-DATA-TABLE-GROUP-SUMMARY',
        'US-PAGES-DATA-COMPONENTS-DATA-TABLE-NESTED-GROUP',
        'US-PAGES-DATA-COMPONENTS-DATA-TABLE-NO-MATCH',
        'US-PAGES-DATA-COMPONENTS-DATA-TABLE-RECORD-PICKER',
        'US-PAGES-DATA-COMPONENTS-DATA-TABLE-RELATIVE-TIME',
        'US-PAGES-DATA-COMPONENTS-DATA-TABLE-ROW-EXPAND',
        'US-PAGES-DATA-COMPONENTS-DATA-TABLE-SERVER-SEARCH',
        'US-PAGES-DATA-COMPONENTS-DATA-TABLE-SUMMARY',
        'US-PAGES-DATA-COMPONENTS-DATA-TABLE-TOOLBAR-CREATE',
        'US-PAGES-DATA-COMPONENTS-DATA-TABLE-VALUE-LABELS',
        'US-PAGES-DATA-COMPONENTS-RUNTIME-VIEWS',
        'US-PAGES-DATA-COMPONENTS-SELECT-PUBLISHES',
        'US-PAGES-DATA-COMPONENTS-VIEW-STATE',
      ],
    }),
    defineArticle({
      slug: 'data-components-grid-editing',
      title: 'Working in the Grid',
      description:
        'What a table with editable columns does unconfigured: the cell cursor, ranges and the fill handle, the trailing row that creates records, and live refresh.',
      keywords: [
        'sovrium',
        'data table',
        'inline editing',
        'cell editor',
        'fill handle',
        'keyboard navigation',
      ],
      order: 3401,
      sidebarLabel: 'Working in the Grid',
      body: gridEditingBody,
      documents: [],
      stories: [
        'US-PAGES-DATA-COMPONENTS-DATA-TABLE-ADD-ROW',
        'US-PAGES-DATA-COMPONENTS-DATA-TABLE-CELL-EDITORS',
        'US-PAGES-DATA-COMPONENTS-DATA-TABLE-CELL-RENDERERS',
        'US-PAGES-DATA-COMPONENTS-DATA-TABLE-FILL-HANDLE',
        'US-PAGES-DATA-COMPONENTS-DATA-TABLE-GROUPED-EDITING',
        'US-PAGES-DATA-COMPONENTS-DATA-TABLE-INLINE-SELECT-EDIT',
        'US-PAGES-DATA-COMPONENTS-DATA-TABLE-KEYBOARD-NAV',
        'US-PAGES-DATA-COMPONENTS-DATA-TABLE-LIVE-REFRESH',
        'US-PAGES-INTERACTIVITY-AUTO-SAVE-004',
        'US-PAGES-INTERACTIVITY-AUTO-SAVE-006',
        'US-PAGES-INTERACTIVITY-CLIPBOARD-OPERATIONS-001',
        'US-PAGES-INTERACTIVITY-CLIPBOARD-OPERATIONS-002',
      ],
    }),
    defineArticle({
      slug: 'data-components-row-actions',
      title: 'Row and Bulk Actions',
      description:
        'Buttons on every row of a grid, and actions on the rows a reader selects: confirmations, conditions, menus and who sees them.',
      keywords: ['sovrium', 'data table', 'row actions', 'bulkActions', 'selection', 'visibleWhen'],
      order: 3400.5,
      sidebarLabel: 'Row and Bulk Actions',
      body: tableActionsBody,
      documents: [],
      stories: [
        'US-PAGES-ACCESS-ACTION-CAPABILITY-GATE',
        'US-PAGES-DATA-COMPONENTS-DATA-TABLE-ACTION-CONFIRM',
        'US-PAGES-DATA-COMPONENTS-DATA-TABLE-OAUTH-ACTION',
        'US-PAGES-DATA-COMPONENTS-DATA-TABLE-VISIBLE-WHEN',
      ],
    }),
    defineArticle({
      slug: 'data-components-form-answers',
      title: "A Grid over a Form's Answers",
      description:
        "One page that lists what any of your forms received, with a column per question — columnsFrom: { form } on a table bound to the form's submissions.",
      keywords: ['sovrium', 'data table', 'columnsFrom', 'form submissions', 'reveal', 'inbox'],
      order: 3403,
      sidebarLabel: 'Form Answers in a Grid',
      body: tableFormAnswersBody,
      documents: [],
      stories: ['US-PAGES-DATA-COMPONENTS-DATA-TABLE-COLUMNS-FROM-FORM'],
    }),
    defineArticle({
      slug: 'data-components-row-expand-inline',
      title: 'Opening a Row Inline',
      description:
        'rowExpand.placement: inline — the record of a row drawn as one full-width row under it, so the rest of the list stays in sight.',
      keywords: ['sovrium', 'data table', 'rowExpand', 'placement', 'inline', 'expand row'],
      order: 3405,
      sidebarLabel: 'Opening a Row Inline',
      body: tableRowExpandBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'data-components-lists',
      title: 'Lists',
      description:
        'The list component — a vertical run of records drawn from a per-record template, with Load More paging.',
      keywords: ['sovrium', 'list', 'listDisplay', 'itemTemplate', 'loadMore', 'maxItems'],
      order: 3402,
      sidebarLabel: 'Lists',
      body: dataListBody,
      documents: [componentType('list')],
      stories: [
        'US-PAGES-DATA-COMPONENTS-DATA-LIST-HIDE-WHEN-EMPTY',
        'US-PAGES-DATA-COMPONENTS-DATA-LIST-ITEM-LAYOUT',
      ],
    }),
    defineArticle({
      slug: 'data-components-lists-own-rows',
      title: "A Reader's Own Rows in a List",
      description:
        "dataSource.mine: each reader's own related row on every item of a list, a gallery or a progress bar, and a toggle that creates or deletes it.",
      keywords: ['sovrium', 'list', 'mine', 'toggle', 'checklist', 'to-do', 'per-reader'],
      order: 3402.5,
      sidebarLabel: 'Own Rows in a List',
      body: listMineBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'data-components-boards',
      title: 'Kanban Boards',
      description:
        'The kanban component — records grouped into columns by a field value, with drag-and-drop between them — and the colour rules the record views share.',
      keywords: ['sovrium', 'gallery', 'masonry', 'kanban', 'swimlanes', 'drag and drop'],
      order: 3404,
      sidebarLabel: 'Kanban',
      body: kanbanBody,
      documents: [componentType('kanban')],
      stories: [
        'US-DESIGN-SYSTEM-COMPONENT-TYPES-DATA-GAPS',
        'US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-001',
        'US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-002',
        'US-PAGES-DATA-COMPONENTS-DATA-KANBAN',
        'US-PAGES-DATA-COMPONENTS-DATA-KANBAN-BADGE-OPTION-LABEL',
        'US-PAGES-DATA-COMPONENTS-DATA-KANBAN-CLICK-WHILE-DRAGGABLE',
        'US-PAGES-DATA-COMPONENTS-DATA-KANBAN-COLORED-SELECT-GROUP-BY',
        'US-PAGES-DATA-COMPONENTS-DATA-KANBAN-COLUMN-SIZING',
        'US-PAGES-DATA-COMPONENTS-DATA-KANBAN-COLUMN-TOTALS-AND-FOOTER-LABELS',
        'US-PAGES-DATA-COMPONENTS-DATA-KANBAN-DROP-HOOKS',
        'US-PAGES-DATA-COMPONENTS-DATA-KANBAN-SWIMLANES',
        'US-PAGES-DATA-COMPONENTS-DATA-KANBAN-SYSTEM-READ-ENDPOINT-DATA-SOURCE',
        'US-PAGES-DATA-COMPONENTS-DATA-TABLE-OPTION-COLORS',
        'US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-004',
      ],
    }),
    defineArticle({
      slug: 'data-components-galleries',
      title: 'Galleries',
      description:
        'The gallery component — a responsive card grid over records, in a uniform grid, a masonry wall or a carousel.',
      keywords: ['sovrium', 'gallery', 'card grid', 'masonry', 'carousel', 'gridColumns'],
      order: 3406,
      sidebarLabel: 'Galleries',
      body: galleryBody,
      documents: [componentType('gallery'), componentType('carousel')],
      stories: [
        'US-PAGES-DATA-COMPONENTS-DATA-GALLERY',
        'US-PAGES-DATA-COMPONENTS-DATA-GALLERY-FEATURED-CARD',
        'US-PAGES-DATA-COMPONENTS-DATA-GALLERY-SYSTEM-READ-ENDPOINT-DATA-SOURCE',
      ],
    }),
    defineArticle({
      slug: 'data-components-calendars',
      title: 'Calendars',
      description: 'The calendar component — a month, week or day view of date-bearing records.',
      keywords: ['sovrium', 'calendar', 'dateField', 'endDateField', 'defaultView', 'month'],
      order: 3407,
      sidebarLabel: 'Calendars',
      body: calendarBody,
      documents: [componentType('event-calendar')],
      stories: [
        'US-PAGES-DATA-COMPONENTS-DATA-CALENDAR',
        'US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-ALL-DAY-FIELD',
        'US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-DAY-MIN-HEIGHT',
        'US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-EVENT-CHIP-TOOLTIP',
        'US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-SYSTEM-READ-ENDPOINT-DATA-SOURCE',
        'US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-VISIBLE-PERIOD',
      ],
    }),
    defineArticle({
      slug: 'data-components-charts',
      title: 'Charts',
      description:
        'The chart component — six chart types over an aggregate of records, with series, axes, a legend and a tooltip.',
      keywords: ['sovrium', 'chart', 'chartType', 'bar', 'line', 'pie'],
      order: 3408,
      sidebarLabel: 'Charts',
      body: chartBody,
      documents: [componentType('chart')],
      stories: [
        'US-PAGES-ACCESSIBILITY',
        'US-PAGES-DATA-COMPONENTS-DATA-CHART-001',
        'US-PAGES-DATA-COMPONENTS-DATA-CHART-002',
        'US-PAGES-DATA-COMPONENTS-DATA-CHART-003',
        'US-PAGES-DATA-COMPONENTS-DATA-CHART-004',
        'US-PAGES-DATA-COMPONENTS-DATA-CHART-005',
        'US-PAGES-DATA-COMPONENTS-DATA-CHART-ACCESSIBLE-NAME',
        'US-PAGES-DATA-COMPONENTS-DATA-CHART-AGGREGATE-COLOR',
        'US-PAGES-DATA-COMPONENTS-DATA-CHART-EMPTY-STATE-REGION',
        'US-PAGES-DATA-COMPONENTS-DATA-CHART-FIELD-OPTIONS',
        'US-PAGES-DATA-COMPONENTS-DATA-CHART-PERCENTILES',
        'US-PAGES-DATA-COMPONENTS-DATA-CHART-SHAPES',
      ],
    }),
    defineArticle({
      slug: 'data-components-kpis',
      title: 'KPI Cards',
      description:
        'The kpi component — a single summary metric, with an optional comparison, sparkline and thresholds.',
      keywords: ['sovrium', 'kpi', 'stat card', 'metric', 'kpiAggregate', 'kpiFormat'],
      order: 3410,
      sidebarLabel: 'KPI Cards',
      body: kpiBody,
      documents: [componentType('kpi')],
      stories: [
        'US-PAGES-DATA-COMPONENTS-DATA-KPI-001',
        'US-PAGES-DATA-COMPONENTS-DATA-KPI-002',
        'US-PAGES-DATA-COMPONENTS-DATA-KPI-003',
        'US-PAGES-DATA-COMPONENTS-DATA-KPI-PERCENTILE',
        'US-PAGES-DATA-COMPONENTS-DATA-KPI-READ-BUDGET',
        'US-PAGES-DATA-COMPONENTS-DATA-KPI-SIZE-TONE',
      ],
    }),
    defineArticle({
      slug: 'data-components-matrix',
      title: 'The Matrix Grid',
      description:
        'The matrix component — two sets of graph nodes crossed into a grid whose cells are glyphs, with its accessible twin.',
      keywords: ['sovrium', 'matrix', 'graph', 'nodes', 'edges', 'glyph'],
      order: 3412,
      sidebarLabel: 'Matrix',
      body: matrixBody,
      documents: [componentType('matrix')],
      stories: [
        'US-PAGES-DATA-COMPONENTS-DATA-MATRIX-ACCESSIBLE-TWIN',
        'US-PAGES-DATA-COMPONENTS-DATA-MATRIX-CELL-GLYPHS',
        'US-PAGES-DATA-COMPONENTS-DATA-MATRIX-EMPTY-AND-DEGRADED',
        'US-PAGES-DATA-COMPONENTS-DATA-MATRIX-GRID-RENDERING',
        'US-PAGES-DATA-COMPONENTS-DATA-MATRIX-SCHEMA-REFUSALS',
        'US-PAGES-DATA-COMPONENTS-DATA-MATRIX-TABLES-SOURCE',
      ],
    }),
    defineArticle({
      slug: 'data-components-spreadsheets',
      title: 'Spreadsheets',
      description:
        "The spreadsheet component — one record's sheet field edited in place: a formula bar, lettered columns, numbered rows and sheet tabs.",
      keywords: ['sovrium', 'spreadsheet', 'sheet', 'cells', 'formula bar', 'workbook'],
      order: 3413,
      sidebarLabel: 'Spreadsheets',
      body: spreadsheetBody,
      documents: [componentType('spreadsheet')],
      stories: [
        'US-PAGES-DATA-COMPONENTS-SHEET',
        'US-PAGES-DATA-COMPONENTS-SHEET-CLEAN-UP',
        'US-PAGES-DATA-COMPONENTS-SHEET-LAYOUT-AND-FIND',
      ],
    }),
    defineArticle({
      slug: 'data-components-graph',
      title: 'The Graph Drawing',
      description:
        'The graph component — nodes laid out in ordered columns or in lanes of chained steps, with the edges running between them.',
      keywords: ['sovrium', 'graph', 'node-link', 'layered', 'lanes', 'stations'],
      order: 3414,
      sidebarLabel: 'Graph',
      body: graphBody,
      documents: [componentType('graph')],
      stories: [
        'US-PAGES-DATA-COMPONENTS-DATA-GRAPH-ACCESSIBLE-TWIN',
        'US-PAGES-DATA-COMPONENTS-DATA-GRAPH-COLUMN-RENDERING',
        'US-PAGES-DATA-COMPONENTS-DATA-GRAPH-EMPTY-AND-DEGRADED-READS',
        'US-PAGES-DATA-COMPONENTS-DATA-GRAPH-LANE-RENDERING',
        'US-PAGES-DATA-COMPONENTS-DATA-GRAPH-SCHEMA-REFUSALS',
        'US-PAGES-DATA-COMPONENTS-DATA-GRAPH-SELECTION-AND-REACH',
        'US-PAGES-DATA-COMPONENTS-DATA-GRAPH-TABLES-SOURCE',
      ],
    }),
    defineArticle({
      slug: 'data-components-maps',
      title: 'Maps',
      description:
        'The map component — records drawn as pins at their location, with clustering, a pin card and a list twin; tiles from the operator.',
      keywords: ['sovrium', 'map', 'geolocation', 'pins', 'locationField', 'MAP_TILES_URL'],
      order: 3415,
      sidebarLabel: 'Maps',
      body: mapBody,
      documents: [componentType('map')],
      stories: ['US-PAGES-DATA-COMPONENTS-DATA-MAP-MAP'],
    }),
    defineArticle({
      slug: 'data-components-trees',
      title: 'Trees',
      description:
        'The tree component — the records of one table nested by a relationship to itself, with search, counts and keyboard navigation.',
      keywords: ['sovrium', 'tree', 'hierarchy', 'parentField', 'folders', 'self relationship'],
      order: 3417,
      sidebarLabel: 'Trees',
      body: treeBody,
      documents: [componentType('tree')],
      stories: ['US-PAGES-DATA-COMPONENTS-DATA-TREE-TREE'],
    }),
    ...formArticles,
  ],
})
