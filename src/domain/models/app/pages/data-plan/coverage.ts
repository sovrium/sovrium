/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  planBoardRead,
  planChartRead,
  planGridRead,
  planKpiRead,
  planListRead,
} from './planned-reads-service'

/**
 * The page data plan's coverage manifest ([internal ref] D2, `Data Plan Coverage`):
 * every data-bearing component type and every binding kind the app schema
 * declares, each mapped to the compiler case that plans its island's first read,
 * or to `'not-planned: <reason>'`.
 *
 * `[internal ref]` reads this object and fails on a
 * type or a kind the schema has and this manifest lacks, so a new binding kind
 * cannot reach a page without someone deciding, here, whether the plan reads it.
 */

/** Drawn by the server in full: its rows are in the HTML, and no island reads them at mount. */
const DRAWN_ON_SERVER =
  'not-planned: drawn by the server in full; its rows are in the HTML and no island reads them at mount'

/** Options for a control, read when the control opens, never at mount. */
const READ_ON_OPEN =
  'not-planned: the options of a control, read when the reader opens it, never at mount (decided behaviour)'

/** A first window that depends on the reader's clock, time zone or viewport. */
const READ_AT_MOUNT_BY_DECISION =
  'not-planned: its first window depends on the reader’s clock, time zone or viewport, which the server does not know; read at mount (decided behaviour)'

/** Outside the shapes the plan covers today; each needs its own case. */
const WAVE_2B = 'not-planned: needs its own compiler case, outside wave 2a’s scope (wave 2b)'

/**
 * A system source drawn by the server at render (a graph, a matrix, a select's
 * options): read in process, as the page's reader, through the caller dispatch
 * (`presentation/api/runtime/page-endpoint-readers.ts`). No island reads it.
 */
const SYSTEM_DRAWN_ON_SERVER =
  'not-planned: drawn by the server at render, read in process as the page’s reader; no island reads it at mount'

/**
 * The variants of a planned case that the case leaves unplanned, each with its
 * reason and its home. Their island reads after mount.
 */
const NOT_PLANNED_VARIANTS = {
  'table: grouped (groupBy) or read as a feed (loadMore, infinite)':
    'not-planned: a group summary with per-group pages, or a cursor protocol the planned query does not share (wave 2b)',
  'table: over a table, bound to a control (bindTo, sharedFilter)':
    'not-planned: its first question waits on the control’s value in the browser (wave 2b)',
  'table: bound to a system endpoint, declaring no pagination':
    'not-planned: it asks for the endpoint’s whole answer, of a size the page cannot bound: read at mount (decided behaviour)',
  'table: bound to a system endpoint, with a summary':
    'not-planned: its footer re-reads the endpoint unwindowed (wave 2b)',
  'table: bound to a system endpoint, on a channel a control opens on a value of its own':
    'not-planned: the channel’s opening value is worked out in the browser (wave 2b)',
  'table: a switcher whose default view the server could not resolve, or a view picked in the address (?view=)':
    'not-planned: the opening view is decided in the browser (wave 2b)',
  'kpi, chart: reduced from a page of records in the browser (no aggregate read)':
    'not-planned: no aggregate read to plan (wave 2b)',
  'kpi, chart, kanban, list: bound to a control (bindTo, sharedFilter)':
    'not-planned: planned on the control’s initial value when the address carries it (wave 2b)',
  'kpi, chart: bound to a system endpoint with a placeholder left in it':
    'not-planned: the endpoint is only known once the page fills it (wave 2b)',
  'event-calendar, timeline: bound to a read model (readModel)':
    'not-planned: its first window depends on the reader’s clock, time zone or viewport, as over a table; read at mount (decided behaviour), by a request of its own',
  'gallery: bound to a read model (readModel)':
    'not-planned: a gallery has no compiler case yet, over a table or a read model; its island reads the read model after mount, by a request of its own (wave 2b)',
  'container row template: bound to a read model (readModel)':
    'not-planned: its rows are drawn by the server from the read model’s read, made in process as the page’s reader; no island reads them at mount',
} as const

export const DATA_PLAN_COVERAGE = {
  componentTypes: {
    avatar: DRAWN_ON_SERVER,
    button: READ_ON_OPEN,
    carousel: DRAWN_ON_SERVER,
    chart: planChartRead,
    code: 'not-planned: its content is read from a file or a record when the page is drawn, in process as the page’s reader',
    combobox: READ_ON_OPEN,
    comments: WAVE_2B,
    container: DRAWN_ON_SERVER,
    'description-list': DRAWN_ON_SERVER,
    'event-calendar': READ_AT_MOUNT_BY_DECISION,
    'filter-bar': READ_ON_OPEN,
    form: 'not-planned: a form reads its record when the page is drawn, as the page-level record',
    gallery: WAVE_2B,
    graph:
      'not-planned: over a system source, drawn by the server at render; over tables, read by its island after mount (wave 2b)',
    kanban: planBoardRead,
    kpi: planKpiRead,
    list: planListRead,
    map: READ_AT_MOUNT_BY_DECISION,
    matrix:
      'not-planned: over a system source, drawn by the server at render; over tables, read by its island after mount (wave 2b)',
    'message-scroller':
      'not-planned: reads a live conversation stream, not a table read the plan answers; read at mount (decided behaviour)',
    'native-select': READ_ON_OPEN,
    progress: DRAWN_ON_SERVER,
    'record-field':
      'not-planned: over a table its value is in the HTML; over a system detail endpoint its island reads the record after mount, with a request of its own (wave 2b)',
    'record-picker': READ_ON_OPEN,
    select: READ_ON_OPEN,
    sheet: 'not-planned: a drawer reads its record when the reader opens it',
    sidebar: 'not-planned: its badges and entries are drawn by the server with the page shell',
    spreadsheet: WAVE_2B,
    table: planGridRead,
    tabs: 'not-planned: its panels are in the HTML; a counted tab reads its figure after mount, with a request of its own outside the batch (wave 2b)',
    timeline: READ_AT_MOUNT_BY_DECISION,
    tree: WAVE_2B,
  },
  bindingKinds: {
    AuthSource: 'not-planned: the signed-in account, read from the session the page already holds',
    ChartDataSource: planChartRead,
    CodeContentFrom:
      'not-planned: a file or a record field read when the page is drawn, in process as the page’s reader',
    DataBoundComponentDataSource: planBoardRead,
    DataSource: planGridRead,
    DataTableColumnsFrom:
      'not-planned: the columns of a grid, resolved from the table when the page is drawn',
    DataTableComponentDataSource: planGridRead,
    DescriptionListFieldsFromItem: DRAWN_ON_SERVER,
    FilterBarFieldsFrom:
      'not-planned: the fields of a filter bar, resolved from the table when the page is drawn',
    GraphDataSource: WAVE_2B,
    GraphSystemDataSource: SYSTEM_DRAWN_ON_SERVER,
    GraphSystemSource: SYSTEM_DRAWN_ON_SERVER,
    GraphTablesSource: WAVE_2B,
    KpiDataSource: planKpiRead,
    KpiReadModelSource: planKpiRead,
    ListComponentDataSource: planListRead,
    MatrixDataSource: WAVE_2B,
    MatrixSystemDataSource: SYSTEM_DRAWN_ON_SERVER,
    MatrixSystemSource: SYSTEM_DRAWN_ON_SERVER,
    PageCollection:
      'not-planned: a collection page reads its entry when the page is drawn, in the head phase',
    PageDataSourceBinding:
      'not-planned: the page-level record, read when the page is drawn, in the head phase',
    PageSource:
      'not-planned: the page-level record, read when the page is drawn, in the head phase',
    ReadModelSource: planGridRead,
    RecordDrawerDataSource: 'not-planned: a drawer reads its record when the reader opens it',
    RecordDrawerDataSourceBinding:
      'not-planned: a drawer reads its record when the reader opens it',
    RecordFieldDataSource:
      'not-planned: a table binding’s value is in the HTML; a system detail endpoint’s record is read by the field’s island after mount (wave 2b)',
    RecordPickerSource: READ_ON_OPEN,
    SelectOptionSource: READ_ON_OPEN,
    SelectOptionSourceBinding: READ_ON_OPEN,
    SelectOptionsFrom: READ_ON_OPEN,
    SelectSystemOptionSource: SYSTEM_DRAWN_ON_SERVER,
    SidebarBadgeSource: 'not-planned: a badge is drawn by the server with the page shell',
    SidebarChildrenSource: 'not-planned: the entries are drawn by the server with the page shell',
    SidebarGroupSource: 'not-planned: the entries are drawn by the server with the page shell',
    SidebarItemSource: 'not-planned: the entries are drawn by the server with the page shell',
    table: WAVE_2B,
  },
  notPlannedVariants: NOT_PLANNED_VARIANTS,
} as const
