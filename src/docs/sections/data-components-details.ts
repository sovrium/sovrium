/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import calendarEventsBody from '@/domain/models/app/pages/components/component-types/data/calendar/calendar-events.docs.md' with { type: 'file' }
import carouselBody from '@/domain/models/app/pages/components/component-types/data/carousel.docs.md' with { type: 'file' }
import chartTimeBody from '@/domain/models/app/pages/components/component-types/data/chart/chart-time.docs.md' with { type: 'file' }
import filterBarBody from '@/domain/models/app/pages/components/component-types/data/filter-bar.docs.md' with { type: 'file' }
import kanbanColumnsBody from '@/domain/models/app/pages/components/component-types/data/kanban/kanban-columns.docs.md' with { type: 'file' }
import recordColorsBody from '@/domain/models/app/pages/components/component-types/data/kanban/record-colors.docs.md' with { type: 'file' }
import kpiRatesBody from '@/domain/models/app/pages/components/component-types/data/kpi/kpi-rates.docs.md' with { type: 'file' }
import listFeedBody from '@/domain/models/app/pages/components/component-types/data/list/list-feed.docs.md' with { type: 'file' }
import listPagingBody from '@/domain/models/app/pages/components/component-types/data/list/list-paging.docs.md' with { type: 'file' }
import spreadsheetFormulasBody from '@/domain/models/app/pages/components/component-types/data/spreadsheet/spreadsheet-formulas.docs.md' with { type: 'file' }
import tableBulkActionsBody from '@/domain/models/app/pages/components/component-types/data/table/table-bulk-actions.docs.md' with { type: 'file' }
import tableFormatsBody from '@/domain/models/app/pages/components/component-types/data/table/table-formats.docs.md' with { type: 'file' }
import tableGroupsBody from '@/domain/models/app/pages/components/component-types/data/table/table-groups.docs.md' with { type: 'file' }
import tablePagingBody from '@/domain/models/app/pages/components/component-types/data/table/table-paging.docs.md' with { type: 'file' }
import tableRowClickBody from '@/domain/models/app/pages/components/component-types/data/table/table-row-click.docs.md' with { type: 'file' }
import { componentType } from './component-directives'
import { defineArticle } from './define'
import type { DocArticle } from './define'

/** The Data Components articles split from their component's page, each answering one request. */
export const detailArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'data-components-cell-formats',
    title: 'Formatting Grid Cells',
    description:
      'How a grid column reads its values: the default per field type, format, renamed values, copy buttons, chip styles and cellStyle colour rules.',
    keywords: ['sovrium', 'data table', 'format', 'cellStyle', 'valueLabels', 'currency'],
    order: 3400.1,
    sidebarLabel: 'Cell Formats',
    body: tableFormatsBody,
    documents: [],
    stories: [
      'US-PAGES-DATA-COMPONENTS-COLUMN-FORMAT-BYTES',
      'US-PAGES-DATA-COMPONENTS-COLUMN-FORMAT-DURATION',
      'US-PAGES-DATA-COMPONENTS-DATA-TABLE-RELATIVE-TIME',
      'US-PAGES-DATA-COMPONENTS-DATA-TABLE-VALUE-LABELS',
    ],
  }),
  defineArticle({
    slug: 'data-components-grid-groups',
    title: 'Grouping and Totals in a Grid',
    description:
      "A grid read through one of its table's views, grouped by a field, with totals for the grid and for each group.",
    keywords: ['sovrium', 'data table', 'groupBy', 'summary', 'view', 'totals'],
    order: 3400.2,
    sidebarLabel: 'Groups & Totals',
    body: tableGroupsBody,
    documents: [],
    stories: [
      'US-PAGES-DATA-COMPONENTS-DATA-TABLE-GROUP-SUMMARY',
      'US-PAGES-DATA-COMPONENTS-DATA-TABLE-NESTED-GROUP',
      'US-PAGES-DATA-COMPONENTS-DATA-TABLE-SUMMARY',
      'US-PAGES-DATA-COMPONENTS-RUNTIME-VIEWS',
    ],
  }),
  defineArticle({
    slug: 'data-components-grid-paging',
    title: 'Searching and Paging a Grid',
    description:
      'A search box composed beside a grid, its page size and paging style, and the arrangement a reader finds again on her next visit.',
    keywords: ['sovrium', 'data table', 'pagination', 'search', 'loadMore', 'view state'],
    order: 3400.3,
    sidebarLabel: 'Search & Paging',
    body: tablePagingBody,
    documents: [],
    stories: [
      'US-PAGES-DATA-COMPONENTS-DATA-TABLE-COMPOSED-TOOLBAR',
      'US-PAGES-DATA-COMPONENTS-DATA-TABLE-SERVER-SEARCH',
      'US-PAGES-DATA-COMPONENTS-VIEW-STATE',
    ],
  }),
  defineArticle({
    slug: 'data-components-filter-bar',
    title: 'Filter Bars',
    description:
      'The filter-bar component: filter conditions a reader builds, published to every grid, board or chart on the same channel.',
    keywords: ['sovrium', 'filter-bar', 'filters', 'conditions', 'bindTo', 'sharedFilter'],
    order: 3400.35,
    sidebarLabel: 'Filter Bars',
    body: filterBarBody,
    documents: [componentType('filter-bar')],
    stories: ['US-DESIGN-SYSTEM-COMPONENT-TYPES-DATA-FILTER-BAR'],
  }),
  defineArticle({
    slug: 'data-components-row-click',
    title: 'Clicking a Row in a Grid',
    description:
      'What a click on a grid row does: open its record in a panel beside the grid, go to a page, open a sheet, or move a player.',
    keywords: ['sovrium', 'data table', 'onRowClick', 'rowExpand', 'openSheet', 'navigate'],
    order: 3400.4,
    sidebarLabel: 'Clicking a Row',
    body: tableRowClickBody,
    documents: [],
    stories: ['US-PAGES-DATA-COMPONENTS-DATA-TABLE-ROW-EXPAND'],
  }),
  defineArticle({
    slug: 'data-components-bulk-actions',
    title: 'Bulk Actions on Selected Rows',
    description:
      'Checkboxes on a grid, and the actions a reader runs on every row she ticks: export, delete and your own bulkActions.',
    keywords: ['sovrium', 'data table', 'bulkActions', 'selection', 'export', 'confirm'],
    order: 3400.6,
    sidebarLabel: 'Bulk Actions',
    body: tableBulkActionsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'data-components-lists-paging',
    title: 'Paging and Grouping a List',
    description:
      'How many rows a list draws at a time, its Load More, infinite or numbered paging, the groups of a view, and a list in each row.',
    keywords: ['sovrium', 'list', 'pagination', 'loadMore', 'infinite', 'groupBy'],
    order: 3402.1,
    sidebarLabel: 'List Paging & Groups',
    body: listPagingBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'data-components-lists-feed',
    title: 'A List as a Feed',
    description:
      'itemTemplate.body: a rich-text or long-text field drawn whole under each row of a list, as a news feed or a journal does.',
    keywords: ['sovrium', 'list', 'feed', 'itemTemplate', 'body', 'rich-text'],
    order: 3402.2,
    sidebarLabel: 'List as a Feed',
    body: listFeedBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'data-components-board-columns',
    title: 'Kanban Columns and Drops',
    description:
      'The columns of a kanban board: counts and totals in each header, folded and sized columns, a question after a drop, and swimlanes.',
    keywords: ['sovrium', 'kanban', 'aggregate', 'swimlanes', 'onDrop', 'columnSizing'],
    order: 3404.1,
    sidebarLabel: 'Kanban Columns',
    body: kanbanColumnsBody,
    documents: [],
    stories: [
      'US-PAGES-DATA-COMPONENTS-DATA-KANBAN-COLUMN-SIZING',
      'US-PAGES-DATA-COMPONENTS-DATA-KANBAN-COLUMN-TOTALS-AND-FOOTER-LABELS',
      'US-PAGES-DATA-COMPONENTS-DATA-KANBAN-DROP-HOOKS',
      'US-PAGES-DATA-COMPONENTS-DATA-KANBAN-SWIMLANES',
    ],
  }),
  defineArticle({
    slug: 'data-components-record-colors',
    title: 'Colouring Records by a Field',
    description:
      'How a kanban card, a calendar event and a timeline item take the colour of an option of a choice field.',
    keywords: ['sovrium', 'colorField', 'option colors', 'kanban', 'calendar', 'timeline'],
    order: 3404.2,
    sidebarLabel: 'Record Colours',
    body: recordColorsBody,
    documents: [],
    stories: [
      'US-PAGES-DATA-COMPONENTS-DATA-KANBAN-COLORED-SELECT-GROUP-BY',
      'US-PAGES-DATA-COMPONENTS-DATA-TABLE-OPTION-COLORS',
    ],
  }),
  defineArticle({
    slug: 'data-components-carousels',
    title: 'Carousels',
    description:
      "The carousel component: a gallery's record cards on one track, walked with the arrow buttons or the keyboard.",
    keywords: ['sovrium', 'carousel', 'slider', 'galleryCard', 'cards', 'track'],
    order: 3406.5,
    sidebarLabel: 'Carousels',
    body: carouselBody,
    documents: [componentType('carousel')],
    stories: [],
  }),
  defineArticle({
    slug: 'data-components-calendar-events',
    title: 'Calendar Clicks, Colours and Sizes',
    description:
      'What a click on a calendar event or date does, events coloured by a choice field, and the size and style of the month grid.',
    keywords: ['sovrium', 'calendar', 'onEventClick', 'colorField', 'dayMinHeight', 'classes'],
    order: 3407.5,
    sidebarLabel: 'Calendar Events',
    body: calendarEventsBody,
    documents: [],
    stories: [
      'US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-DAY-MIN-HEIGHT',
      'US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-EVENT-CHIP-TOOLTIP',
    ],
  }),
  defineArticle({
    slug: 'data-components-charts-time',
    title: 'Charts over Time and Histograms',
    description:
      'A chart whose categories are dates bucketed by hour, day, week, month, quarter or year, or ranges of a number.',
    keywords: ['sovrium', 'chart', 'interval', 'bins', 'histogram', 'fillEmpty'],
    order: 3408.5,
    sidebarLabel: 'Charts over Time',
    body: chartTimeBody,
    documents: [],
    stories: ['US-PAGES-DATA-COMPONENTS-DATA-CHART-PERCENTILES'],
  }),
  defineArticle({
    slug: 'data-components-kpi-rates',
    title: 'Rates and Live Figures in a KPI',
    description:
      'A KPI card showing two counts as one percentage, or a figure read from a system endpoint and read again on an interval.',
    keywords: ['sovrium', 'kpi', 'ratio', 'numerator', 'denominator', 'pollIntervalMs'],
    order: 3410.5,
    sidebarLabel: 'KPI Rates',
    body: kpiRatesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'data-components-spreadsheet-formulas',
    title: 'Spreadsheet Formulas and Data Tools',
    description:
      'What a spreadsheet computes: formulas over its cells, error values and limits, named ranges and functions, and the Data menu.',
    keywords: ['sovrium', 'spreadsheet', 'formula', 'named range', '#REF!', 'remove duplicates'],
    order: 3413.5,
    sidebarLabel: 'Sheet Formulas',
    body: spreadsheetFormulasBody,
    documents: [],
    stories: ['US-PAGES-DATA-COMPONENTS-SHEET-CLEAN-UP'],
  }),
]
