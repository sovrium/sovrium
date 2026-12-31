/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  fieldsOutsideView,
  filterFieldNames,
  findDeclaredView,
  findViewByKey,
  isQueryView,
  intersectViewFields,
  viewReadFields,
  isPublicView,
  maskViewDefinition,
  mergeViewFilter,
  sortFieldNames,
  viewFieldsServedTo,
  viewFilterConditions,
  viewFiltersForReader,
  viewGroupByForReader,
  viewReader,
  viewSortParam,
} from './view-read-service'
import type { App } from '@/domain/models/app'

const views = [
  { id: 'open_campaigns', name: 'Open campaigns' },
  { id: 7, name: 'Seven' },
] as const

/** The clock every read of these tests is made at. */
const CLOCK = { today: '2026-10-09', now: '2026-10-09T15:30:00.000Z', zone: 'UTC' }

describe('findViewByKey', () => {
  test('matches a view by its id', () => {
    expect(findViewByKey(views, 'open_campaigns')?.name).toBe('Open campaigns')
  })

  test('matches a view by its name', () => {
    expect(findViewByKey(views, 'Open campaigns')?.id).toBe('open_campaigns')
  })

  test('matches a numeric id given as text', () => {
    expect(findViewByKey(views, '7')?.name).toBe('Seven')
  })

  test('answers undefined for an unknown key or no views', () => {
    expect(findViewByKey(views, 'nope')).toBeUndefined()
    expect(findViewByKey(undefined, 'open_campaigns')).toBeUndefined()
  })
})

describe('a view written as a query', () => {
  const declared = [
    { id: 'open', name: 'Open' },
    { id: 'totals', name: 'Totals', query: 'SELECT 1 AS n' },
  ] as const

  test('is not found by the lookup every road reads records through', () => {
    expect(findViewByKey(declared, 'totals')).toBeUndefined()
    expect(findViewByKey(declared, 'Totals')).toBeUndefined()
    expect(findViewByKey(declared, 'open')?.name).toBe('Open')
  })

  test('is found by the lookup of the config checks', () => {
    expect(findDeclaredView(declared, 'Totals')?.id).toBe('totals')
  })

  test('is told apart from a described view', () => {
    expect(isQueryView({ query: 'SELECT 1' })).toBe(true)
    expect(isQueryView({})).toBe(false)
  })
})

describe('isPublicView', () => {
  test('only the public literal counts', () => {
    expect(isPublicView({ permissions: { public: true } })).toBe(true)
    expect(isPublicView({ permissions: { read: 'all' } })).toBe(false)
    expect(isPublicView({})).toBe(false)
  })
})

describe('viewFilterConditions / mergeViewFilter', () => {
  const disabled = { field: 'disabled', operator: 'isFalse', value: false }
  const spring = { field: 'name', operator: 'contains', value: 'Spring' }

  test('an and root contributes its children', () => {
    expect(viewFilterConditions({ and: [disabled] })).toEqual([disabled])
  })

  test('a leaf or an or root contributes itself', () => {
    expect(viewFilterConditions(disabled)).toEqual([disabled])
    const either = { or: [disabled, spring] }
    expect(viewFilterConditions(either)).toEqual([either])
  })

  test('the caller filter is AND-merged after the view filter, never replacing it', () => {
    expect(mergeViewFilter({ and: [disabled] }, { and: [spring] })).toEqual({
      and: [disabled, spring],
    })
  })

  test('no filter on either side is no filter', () => {
    expect(mergeViewFilter(undefined, undefined)).toBeUndefined()
  })
})

describe('viewSortParam', () => {
  test('joins the sorts as field:direction pairs', () => {
    expect(
      viewSortParam([
        { field: 'deadline', direction: 'asc' },
        { field: 'name', direction: 'desc' },
      ])
    ).toBe('deadline:asc,name:desc')
    expect(viewSortParam([])).toBeUndefined()
  })
})

describe('intersectViewFields', () => {
  const list = ['name', 'status', 'deadline']

  test('no caller selection serves the whole list', () => {
    expect(intersectViewFields(list, undefined)).toBe('name,status,deadline')
  })

  test('a caller selection is intersected with the list', () => {
    expect(intersectViewFields(list, 'name,owner_email')).toBe('name')
  })

  test('a selection wholly outside the list selects no user column, never every column', () => {
    expect(intersectViewFields(list, 'owner_email')).toBe('id')
  })

  test('a view with no list passes the caller selection through', () => {
    expect(intersectViewFields(undefined, 'a,b')).toBe('a,b')
    expect(intersectViewFields([], undefined)).toBeUndefined()
  })
})

describe('fieldsOutsideView', () => {
  test('names the first column the view does not serve', () => {
    const names = [
      ...filterFieldNames({ and: [{ or: [{ field: 'owner_email', operator: 'eq', value: 1 }] }] }),
      ...sortFieldNames('name:asc'),
    ]
    expect(fieldsOutsideView(['name'], names)).toBe('owner_email')
  })

  test('envelope columns and a view with no list restrict nothing', () => {
    expect(fieldsOutsideView(['name'], ['id', 'createdAt'])).toBeUndefined()
    expect(fieldsOutsideView(undefined, ['anything'])).toBeUndefined()
  })
})

const canRead = (field: string) => field !== 'audit_note'

describe('maskViewDefinition', () => {
  test('keeps only the readable fields, conditions, sorts and grouping', () => {
    const masked = maskViewDefinition(
      {
        id: 'triage',
        name: 'Triage',
        fields: ['description', 'audit_note', 'amount'],
        filters: {
          and: [
            { field: 'amount', operator: 'greaterThan', value: 50 },
            {
              or: [
                { field: 'audit_note', operator: 'contains', value: 'dinner' },
                { field: 'description', operator: 'contains', value: 'Lyon' },
              ],
            },
          ],
        },
        sorts: [
          { field: 'audit_note', direction: 'desc' },
          { field: 'amount', direction: 'asc' },
        ],
        groupBy: { field: 'audit_note' },
      },
      canRead
    )
    expect(masked).toEqual({
      id: 'triage',
      name: 'Triage',
      fields: ['description', 'amount'],
      filters: {
        and: [
          { field: 'amount', operator: 'greaterThan', value: 50 },
          { or: [{ field: 'description', operator: 'contains', value: 'Lyon' }] },
        ],
      },
      sorts: [{ field: 'amount', direction: 'asc' }],
    })
  })

  test('omits a filter left with no condition', () => {
    const masked = maskViewDefinition(
      { filters: { and: [{ field: 'audit_note', operator: 'contains', value: 'x' }] } },
      canRead
    )
    expect(masked).toEqual({})
  })

  test('leaves a definition naming only readable fields unchanged', () => {
    const view = {
      fields: ['description'],
      filters: { field: 'amount', operator: 'equals', value: 1 },
      sorts: [{ field: 'amount', direction: 'asc' }],
    }
    expect(maskViewDefinition(view, canRead)).toEqual(view)
  })
})

describe('maskViewDefinition over a flat array of conditions', () => {
  test('masks each condition of the array and keeps the array shape', () => {
    const masked = maskViewDefinition(
      {
        filters: [
          { field: 'description', operator: 'contains', value: 'Lyon' },
          { field: 'audit_note', operator: 'contains', value: 'dinner' },
        ],
      },
      canRead
    )
    expect(masked).toEqual({
      filters: [{ field: 'description', operator: 'contains', value: 'Lyon' }],
    })
  })

  test('leaves an empty array when every condition is hidden', () => {
    const masked = maskViewDefinition(
      { filters: [{ field: 'audit_note', operator: 'contains', value: 'x' }] },
      canRead
    )
    expect(masked).toEqual({ filters: [] })
  })
})

describe('viewReadFields', () => {
  test('a view grouping by a field it does not show still serves that field', () => {
    const view = { fields: ['name', 'city'], groupBy: { field: 'type' } }
    expect(viewReadFields(view, undefined)).toBe('name,city,type')
  })

  test('a grouping field already listed is not repeated', () => {
    expect(
      viewReadFields({ fields: ['type', 'name'], groupBy: { field: 'type' } }, undefined)
    ).toBe('type,name')
  })

  test('a caller narrowing the selection gets exactly that', () => {
    expect(viewReadFields({ fields: ['name', 'city'], groupBy: { field: 'type' } }, 'name')).toBe(
      'name'
    )
  })

  test('a view served ungrouped serves the fields it lists and no other', () => {
    expect(viewReadFields({ fields: ['name', 'city'], groupBy: undefined }, undefined)).toBe(
      'name,city'
    )
  })

  test('a view with no fields list serves every column, grouped or not', () => {
    expect(viewReadFields({ groupBy: { field: 'type' } }, undefined)).toBeUndefined()
  })
})

describe('viewFiltersForReader', () => {
  const reader = { userId: 'u-7', role: 'member' }
  const mine = {
    or: [
      { field: 'owner', operator: 'equals', value: '$currentUser.id' },
      { field: 'collaborators', operator: 'contains', value: '$currentUser.id' },
    ],
  }

  test('writes the reader in wherever a condition names them', () => {
    expect(viewFiltersForReader(mine, reader, CLOCK)).toEqual({
      or: [
        { field: 'owner', operator: 'equals', value: 'u-7' },
        { field: 'collaborators', operator: 'contains', value: 'u-7' },
      ],
    })
  })

  test('a condition naming no reader stands as written', () => {
    const open = { and: [{ field: 'status', operator: 'equals', value: 'open' }] }
    expect(viewFiltersForReader(open, reader, CLOCK)).toEqual(open)
  })

  test('with no reader, a condition naming one matches no row', () => {
    expect(viewFiltersForReader(mine, undefined, CLOCK)).toEqual({ or: [{ or: [] }, { or: [] }] })
  })

  test('a list naming the reader is resolved entry by entry', () => {
    const listed = { field: 'owner', operator: 'in', value: ['$currentUser.id', 'team'] }
    expect(viewFiltersForReader(listed, reader, CLOCK)).toEqual({
      ...listed,
      value: ['u-7', 'team'],
    })
    expect(viewFiltersForReader(listed, undefined, CLOCK)).toEqual({ or: [] })
  })

  test('a reader value nobody has here matches no row', () => {
    const byEmail = { field: 'email', operator: 'equals', value: '$currentUser.email' }
    expect(viewFiltersForReader(byEmail, reader, CLOCK)).toEqual({ or: [] })
  })

  test("given the table's fields, contains on several people reads as membership", () => {
    const fields = [
      { name: 'owner', type: 'user' },
      { name: 'collaborators', type: 'user', allowMultiple: true },
    ]
    expect(viewFiltersForReader(mine, reader, CLOCK, { fields }, undefined)).toEqual({
      or: [
        { field: 'owner', operator: 'equals', value: 'u-7' },
        { field: 'collaborators', operator: 'holdsListMember', value: 'u-7' },
      ],
    })
  })

  test('given the table, a many-to-many condition reads the links as stored', () => {
    const table = {
      name: 'articles',
      fields: [
        {
          name: 'labels',
          type: 'relationship',
          relationType: 'many-to-many',
          relatedTable: 'labels',
        },
      ],
    }
    const filters = { field: 'labels', operator: 'notEquals', value: 4 }
    expect(viewFiltersForReader(filters, reader, CLOCK, table, undefined)).toEqual({
      field: 'labels',
      operator: 'matchesLinkedRecords',
      value: {
        operator: 'notIn',
        sourceTable: 'articles',
        relatedTable: 'labels',
        linkTable: 'articles_labels',
        ids: ['4'],
        stored: true,
      },
    })
    // The fields alone: left for the caller to read through the links its reader may see.
    expect(
      viewFiltersForReader(filters, reader, CLOCK, { fields: table.fields }, undefined)
    ).toEqual(filters)
  })
})

describe('viewReader', () => {
  test('a signed-in caller is read as their id and role', () => {
    expect(viewReader('u-7', 'member', false)).toEqual({ userId: 'u-7', role: 'member' })
  })

  test('a visitor with no account is no reader', () => {
    expect(viewReader('guest', 'viewer', true)).toBeUndefined()
    expect(viewReader(undefined, 'viewer', false)).toBeUndefined()
  })
})

describe('a view filter naming an account value', () => {
  const filters = {
    and: [{ field: 'region', operator: 'equals', value: '$currentUser.attributes.region' }],
  }

  test('reads the reader value, and a reader without one matches no row', () => {
    const nadia = { userId: 'u1', role: 'member', attributes: { region: 'north' } }
    expect(viewFiltersForReader(filters, nadia, CLOCK)).toEqual({
      and: [{ field: 'region', operator: 'equals', value: 'north' }],
    })
    expect(viewFiltersForReader(filters, { userId: 'u2', role: 'member' }, CLOCK)).toEqual({
      and: [{ or: [] }],
    })
  })
})

describe('a relative date in a view filter', () => {
  const clock = { today: '2026-10-09', now: '2026-10-09T15:30:00.000Z', zone: 'UTC' }

  test('$today and $today+7d read as the days of the clock', () => {
    const nextWeek = {
      and: [
        { field: 'public_on', operator: 'greaterThan', value: '$today' },
        { field: 'public_on', operator: 'lessThanOrEqual', value: '$today+7d' },
      ],
    }
    expect(viewFiltersForReader(nextWeek, undefined, clock)).toEqual({
      and: [
        { field: 'public_on', operator: 'greaterThan', value: '2026-10-09' },
        { field: 'public_on', operator: 'lessThanOrEqual', value: '2026-10-16' },
      ],
    })
  })

  test('$now-1h reads as the instant an hour before the clock', () => {
    const lastHour = { field: 'checked_at', operator: 'greaterThanOrEqual', value: '$now-1h' }
    expect(viewFiltersForReader(lastHour, undefined, clock)).toEqual({
      ...lastHour,
      value: '2026-10-09T14:30:00.000Z',
    })
  })

  test('$startOfMonth and a week offset, nested in an or under an and', () => {
    const nested = {
      and: [
        {
          or: [
            { field: 'due', operator: 'greaterThanOrEqual', value: '$startOfMonth' },
            { field: 'due', operator: 'equals', value: '$today-2w' },
          ],
        },
      ],
    }
    expect(viewFiltersForReader(nested, undefined, clock)).toEqual({
      and: [
        {
          or: [
            { field: 'due', operator: 'greaterThanOrEqual', value: '2026-10-01' },
            { field: 'due', operator: 'equals', value: '2026-09-25' },
          ],
        },
      ],
    })
  })

  test('a list value is read entry by entry', () => {
    const window = { field: 'due', operator: 'between', value: ['$today', '$startOfNextMonth'] }
    expect(viewFiltersForReader(window, undefined, clock)).toEqual({
      ...window,
      value: ['2026-10-09', '2026-11-01'],
    })
  })

  test('a value claiming to be a relative date and not one matches no row', () => {
    const nextMonth = { field: 'due', operator: 'lessThanOrEqual', value: '$today+1m' }
    expect(viewFiltersForReader(nextMonth, undefined, clock)).toEqual({ or: [] })
    const listed = { field: 'due', operator: 'in', value: ['$today', '$startOfYear'] }
    expect(viewFiltersForReader(listed, undefined, clock)).toEqual({ or: [] })
  })

  test('a value outside the grammar matches no row under every operator', () => {
    for (const operator of [
      'greaterThan',
      'greaterThanOrEqual',
      'lessThan',
      'lessThanOrEqual',
      'equals',
      'notEquals',
      'contains',
    ]) {
      const condition = { field: 'due', operator, value: '$today+1m' }
      expect(viewFiltersForReader(condition, undefined, clock), operator).toEqual({ or: [] })
    }
    for (const operator of ['in', 'notIn', 'between']) {
      const condition = { field: 'due', operator, value: ['$today', '$today+1m'] }
      expect(viewFiltersForReader(condition, undefined, clock), operator).toEqual({ or: [] })
    }
  })

  test('a condition with no relative date comes back as written', () => {
    const plain = { field: 'status', operator: 'equals', value: 'today' }
    expect(viewFiltersForReader(plain, undefined, clock)).toBe(plain)
  })
})

describe('viewGroupByForReader', () => {
  const groupBy = { field: 'region', thenBy: [{ field: 'salary' }] }

  test('keeps the grouping when every level is readable', () => {
    expect(viewGroupByForReader(groupBy, () => true)).toBe(groupBy)
  })

  test('drops the whole grouping when any level is not', () => {
    expect(viewGroupByForReader(groupBy, (field) => field !== 'salary')).toBeUndefined()
    expect(viewGroupByForReader(groupBy, (field) => field !== 'region')).toBeUndefined()
    expect(viewGroupByForReader(undefined, () => true)).toBeUndefined()
  })

  test('maskViewDefinition leaves out a grouping one of whose levels is hidden', () => {
    expect(
      maskViewDefinition({ id: 'v', groupBy }, (field) => field !== 'salary')
    ).not.toHaveProperty('groupBy')
  })
})

describe('viewFieldsServedTo', () => {
  const app = {
    name: 'payroll',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'employees',
        fields: [
          { id: 1, name: 'full_name', type: 'single-line-text' },
          { id: 2, name: 'region', type: 'single-line-text' },
          { id: 3, name: 'salary', type: 'decimal' },
          { id: 4, name: 'annual', type: 'formula', formula: '"salary" * 12' },
        ],
        permissions: { read: 'all', fields: [{ field: 'salary', read: ['admin'] }] },
      },
    ],
  } as unknown as App

  const throughView = { role: 'member', groups: [], readsTable: false }
  const tableReader = { role: 'member', groups: [], readsTable: true }
  const admin = { role: 'admin', groups: [], readsTable: true }
  const names = ['full_name', 'region', 'salary', 'annual']
  const served = (
    view: { readonly fields?: readonly string[] },
    reader: Parameters<typeof viewFieldsServedTo>[3]
  ) => names.filter(viewFieldsServedTo(app, 'employees', view, reader))

  test('a reader the view alone lets in is served the fields it lists', () => {
    expect(served({ fields: ['full_name'] }, throughView)).toEqual(['full_name'])
  })

  test('a listed field still follows its own read rule, and so does a formula over it', () => {
    expect(served({ fields: ['full_name', 'salary', 'annual'] }, throughView)).toEqual([
      'full_name',
    ])
    expect(served({ fields: ['full_name', 'salary', 'annual'] }, tableReader)).toEqual([
      'full_name',
      'region',
    ])
  })

  test('a view listing no fields serves every field she may read', () => {
    expect(served({}, throughView)).toEqual(['full_name', 'region'])
    expect(served({ fields: [] }, throughView)).toEqual(['full_name', 'region'])
  })

  test('someone who reads the table is not held to the list', () => {
    expect(served({ fields: ['full_name'] }, tableReader)).toEqual(['full_name', 'region'])
    expect(served({ fields: ['full_name'] }, admin)).toEqual(names)
  })

  const grouped = (
    view: {
      readonly fields?: readonly string[]
      readonly groupBy: { readonly field: string; readonly thenBy?: readonly { field: string }[] }
    },
    reader: Parameters<typeof viewFieldsServedTo>[3]
  ) => viewGroupByForReader(view.groupBy, viewFieldsServedTo(app, 'employees', view, reader))

  test('a view grouped by a field it does not list, at any level, is ungrouped for her', () => {
    const byRegion = { fields: ['full_name'], groupBy: { field: 'region' } }
    const thenByRegion = {
      fields: ['full_name'],
      groupBy: { field: 'full_name', thenBy: [{ field: 'region' }] },
    }
    for (const view of [byRegion, thenByRegion]) {
      expect(grouped(view, throughView)).toBeUndefined()
      expect(grouped(view, tableReader)).toBe(view.groupBy)
    }
  })

  test('a view listing its grouping field, or no field at all, keeps its groups for her', () => {
    const groupBy = { field: 'region' }
    expect(grouped({ fields: ['full_name', 'region'], groupBy }, throughView)).toBe(groupBy)
    expect(grouped({ groupBy }, throughView)).toBe(groupBy)
  })

  test('a grouping by a field with a closed read rule, or a formula over one, follows the rule', () => {
    for (const field of ['salary', 'annual']) {
      const view = { fields: ['full_name', field], groupBy: { field } }
      expect(grouped(view, throughView)).toBeUndefined()
      expect(grouped(view, tableReader)).toBeUndefined()
      expect(grouped(view, admin)).toBe(view.groupBy)
    }
  })

  test('the rows of a table reader carry the grouping field, those of the view alone do not', () => {
    const view = { fields: ['full_name'], groupBy: { field: 'region' } }
    const rows = (reader: Parameters<typeof viewFieldsServedTo>[3]) =>
      viewReadFields({ fields: view.fields, groupBy: grouped(view, reader) }, undefined)
    expect(rows(tableReader)).toBe('full_name,region')
    expect(rows(throughView)).toBe('full_name')
  })

  test('the definition names the fields the view lists, in every part, for a reader it alone lets in', () => {
    const view = {
      id: 'team',
      fields: ['full_name'],
      groupBy: { field: 'region' },
      sorts: [
        { field: 'region', direction: 'asc' },
        { field: 'full_name', direction: 'asc' },
      ],
      filters: {
        and: [
          { field: 'region', operator: 'equals', value: 'North' },
          { field: 'full_name', operator: 'isNotEmpty', value: '' },
        ],
      },
    }
    expect(
      maskViewDefinition(view, viewFieldsServedTo(app, 'employees', view, throughView))
    ).toEqual({
      id: 'team',
      fields: ['full_name'],
      sorts: [{ field: 'full_name', direction: 'asc' }],
      filters: { and: [{ field: 'full_name', operator: 'isNotEmpty', value: '' }] },
    })
    expect(
      maskViewDefinition(view, viewFieldsServedTo(app, 'employees', view, tableReader))
    ).toEqual(view)
  })
})

describe('every door reading a view resolves it with a clock', () => {
  /**
   * The doors that read a view's rows for someone, each through
   * `viewFiltersForReader` with the clock of its read: the records route and
   * `?view=`, the feed and the emailed file, a graph bound to a view, a
   * relationship's `selection.view` offer, the colour rules, a record
   * trigger watching a view, the filters of a count, rollup or lookup, a table's
   * figures computed over one of its views, and the values a grid's view gives
   * a record created in it. A new door shows up here, and a door that stops
   * calling it does too.
   */
  const DOORS = [
    'src/application/use-cases/automations/record-trigger-filters.ts',
    'src/application/use-cases/tables/link-selection-offer.ts',
    'src/application/use-cases/tables/relational-filter-clock.ts',
    'src/application/use-cases/tables/view-aggregate-program.ts',
    'src/application/use-cases/tables/view-record-colors.ts',
    'src/application/use-cases/tables/view-records-program.ts',
    'src/presentation/api/tables/export-read.ts',
    'src/presentation/api/tables/list-records-view.ts',
    'src/presentation/render/resolve/graph-tables-envelope.ts',
    'src/presentation/render/resolve/view-new-record-conditions.ts',
  ]

  test('the clock is a required argument', () => {
    const condition = { field: 'a', operator: 'equals', value: 1 }
    // @ts-expect-error -- a door that forgot the clock does not compile
    const withoutClock = () => viewFiltersForReader(condition, undefined)
    expect(withoutClock).toThrow()
  })

  test('the doors calling it are the known ones', async () => {
    const files = await Array.fromAsync(new Bun.Glob('src/**/*.{ts,tsx}').scan('.'))
    const callers = await Promise.all(
      files
        .filter((file) => !file.endsWith('.test.ts') && !file.endsWith('view-read-service.ts'))
        .map(async (file) =>
          (await Bun.file(file).text()).includes('viewFiltersForReader(') ? file : ''
        )
    )
    expect(callers.filter((file) => file !== '').sort()).toEqual(DOORS)
  })
})
