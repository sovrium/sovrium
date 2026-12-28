/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

// sovrium-library: block/data-table-toolbar@0.38.0#7c10b3ff4dfc

// The toolbar above the Records grid.

// ── From pages/data/tables.ts (recordsToolbarCopy) ─────────────────────────────
/**
 * The toolbar above the grid, INSTALLED from the library's `data-table-toolbar`
 * block (shadcn's "tasks" toolbar row): the search box and the filter bar on
 * the left, one More holding Export CSV and Import CSV (`moreLabel`), and New
 * on the right. `Console Block Parity`
 * holds it to the block; re-install with
 * `sovrium library add block/data-table-toolbar --update`.
 *
 * NO facet: this page is written once for every table, and a facet names one
 * choice field that most tables do not have. The filter bar offers whatever
 * fields the table the address names declares.
 *
 * The bindings are the table (`$param.table`), the channel and the copy.
 *
 * Export CSV is offered only once the table holds a record the reader may
 * read: with `hideExportWhenEmpty` the menu leaves it out while the grid's read
 * is loading or empty, and both items stay but cannot be chosen while it fails.
 *
 * On a table serving customers, the copy holds the organisation the bar keeps.
 *
 * Import CSV opens the engine's import dialog for the table in the address.
 * The engine draws it only for a caller the table lets create records, so a
 * read-only operator never meets it.
 *
 * New opens the record drawer with no row, which is the drawer's create mode:
 * the same typed controls and refusals as editing a row. It is drawn only for
 * a caller who may make the console's operational writes, so a read-only
 * operator never meets a control the records API would refuse.
 */

import type { TemplateEncoded } from '@/domain/models/app/components'

export const consoleRecordsToolbar: TemplateEncoded = {
  name: 'console-records-toolbar',
  type: 'container',
  render: 'transparent',
  element: 'div',
  props: {
    role: 'toolbar',
    'aria-label': '$t:admin.tables.toolbar',
    className: 'flex flex-wrap items-center gap-2',
  },
  children: [
    {
      type: 'search-input',
      placeholder: '$t:admin.tables.search',
      props: {
        'aria-label': '$t:admin.tables.search',
        className: 'h-8 w-full sm:w-[150px] lg:w-[250px]',
      },
      publishes: {
        bindTo: 'records-filter',
        param: 'q',
      },
    },
    {
      type: 'filter-bar',
      publishes: {
        bindTo: 'records-filter',
      },
      fieldsFrom: {
        table: '$param.table',
      },
    },
    {
      type: 'container',
      element: 'div',
      props: {
        className: 'flex flex-wrap items-center gap-2 sm:ml-auto',
      },
      children: [
        {
          type: 'dropdown-menu',
          triggerLabel: '$t:admin.common.more',
          menuItems: [
            {
              label: '$t:admin.tables.export',
              action: {
                type: 'fetch',
                mode: 'download',
                url: '/api/tables/$param.table/export?format=csv',
                filename: '$param.table.csv',
                bindTo: 'records-filter',
                sharedFilter: { params: ['organization'] },
              },
              hiddenWhenRead: { channel: 'records-filter', state: ['loading', 'empty'] },
              disabledWhenRead: { channel: 'records-filter', state: 'failed' },
            },
            {
              label: '$t:admin.tables.import',
              action: {
                action: 'openImport',
                table: '$param.table',
              },
              disabledWhenRead: { channel: 'records-filter', state: 'failed' },
            },
          ],
        },
        {
          type: 'button',
          label: '$t:admin.common.newRecord',
          variant: 'default',
          disabledWhenRead: { channel: 'records-filter', state: 'failed' },
          action: {
            action: 'openSheet',
            component: 'record-detail-drawer',
          },
          visibility: {
            capability: 'edit-operations',
          },
        },
      ],
    },
  ],
}
