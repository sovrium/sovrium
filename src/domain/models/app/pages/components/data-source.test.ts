/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  CurrentUserPathSchema,
  CurrentUserRefSchema,
  DataSourceMineSchema,
  DataSourceSchema,
  DataFilterSchema,
  DataSortSchema,
  FilterValueSchema,
  PaginationSchema,
  RouteParamRefSchema,
  SharedFilterBindingSchema,
  ViewerRowLookupSchema,
} from './data-source'

describe('DataFilterSchema', () => {
  test('should accept valid filter', () => {
    const result = Schema.decodeSync(DataFilterSchema)({
      field: 'status',
      operator: 'eq',
      value: 'published',
    })
    expect(result.field).toBe('status')
    expect(result.operator).toBe('eq')
    expect(result.value).toBe('published')
  })

  test('should accept numeric filter value', () => {
    const result = Schema.decodeSync(DataFilterSchema)({
      field: 'views',
      operator: 'gte',
      value: 100,
    })
    expect(result.value).toBe(100)
  })

  test('should accept boolean filter value', () => {
    const result = Schema.decodeSync(DataFilterSchema)({
      field: 'published',
      operator: 'eq',
      value: true,
    })
    expect(result.value).toBe(true)
  })

  test('should accept all operators', () => {
    const operators = ['eq', 'neq', 'contains', 'gt', 'lt', 'gte', 'lte'] as const
    for (const operator of operators) {
      const result = Schema.decodeSync(DataFilterSchema)({
        field: 'test',
        operator,
        value: 'x',
      })
      expect(result.operator).toBe(operator)
    }
  })

  test('should reject invalid operator', () => {
    expect(() =>
      Schema.decodeUnknownSync(DataFilterSchema)({
        field: 'test',
        operator: 'like',
        value: 'x',
      })
    ).toThrow()
  })
})

describe('CurrentUserPathSchema', () => {
  const decode = Schema.decodeUnknownSync(CurrentUserPathSchema)

  test('should accept scalar paths id, email, role, isUnrestricted', () => {
    for (const name of ['id', 'email', 'role', 'isUnrestricted'] as const) {
      const result = decode({ kind: 'scalar', name })
      expect(result.kind).toBe('scalar')
      if (result.kind === 'scalar') {
        expect(result.name).toBe(name)
      }
    }
  })

  test('should accept assignment path with tableSlug', () => {
    const result = decode({ kind: 'assignment', tableSlug: 'clients' })
    expect(result.kind).toBe('assignment')
    if (result.kind === 'assignment') {
      expect(result.tableSlug).toBe('clients')
    }
  })

  test('should accept assignment path narrowed to one grant role', () => {
    const result = decode({ kind: 'assignment', tableSlug: 'projects', role: 'project-manager' })
    expect(result).toEqual({ kind: 'assignment', tableSlug: 'projects', role: 'project-manager' })
  })

  test('should reject empty grant role on assignment path', () => {
    expect(() => decode({ kind: 'assignment', tableSlug: 'projects', role: '' })).toThrow()
  })

  test('should accept activeAssignment path', () => {
    const result = decode({ kind: 'activeAssignment' })
    expect(result.kind).toBe('activeAssignment')
  })

  test('should reject unknown scalar name', () => {
    expect(() => decode({ kind: 'scalar', name: 'name' })).toThrow()
  })

  test('should reject empty tableSlug on assignment path', () => {
    expect(() => decode({ kind: 'assignment', tableSlug: '' })).toThrow()
  })

  test('should reject unknown discriminant kind', () => {
    expect(() => decode({ kind: 'wildcard' })).toThrow()
  })
})

describe('CurrentUserRefSchema', () => {
  const decode = Schema.decodeUnknownSync(CurrentUserRefSchema)

  test('should accept ref to scalar.id', () => {
    const result = decode({ kind: 'currentUser', path: { kind: 'scalar', name: 'id' } })
    expect(result.kind).toBe('currentUser')
    expect(result.path.kind).toBe('scalar')
  })

  test('should accept ref to assignments.<table>', () => {
    const result = decode({
      kind: 'currentUser',
      path: { kind: 'assignment', tableSlug: 'projects' },
    })
    expect(result.kind).toBe('currentUser')
    if (result.path.kind === 'assignment') {
      expect(result.path.tableSlug).toBe('projects')
    }
  })

  test('should accept ref to activeAssignment', () => {
    const result = decode({ kind: 'currentUser', path: { kind: 'activeAssignment' } })
    expect(result.path.kind).toBe('activeAssignment')
  })

  test('should reject ref without kind discriminant', () => {
    expect(() => decode({ path: { kind: 'scalar', name: 'id' } })).toThrow()
  })
})

describe('FilterValueSchema ($currentUser support)', () => {
  const decode = Schema.decodeUnknownSync(FilterValueSchema)

  test('should accept string literal', () => {
    expect(decode('published')).toBe('published')
  })

  test('should accept number literal', () => {
    expect(decode(100)).toBe(100)
  })

  test('should accept boolean literal', () => {
    expect(decode(true)).toBe(true)
  })

  test('should accept string-array literal (for op: in)', () => {
    expect(decode(['a', 'b', 'c'])).toEqual(['a', 'b', 'c'])
  })

  test('should accept number-array literal', () => {
    expect(decode([1, 2, 3])).toEqual([1, 2, 3])
  })

  test('should accept $currentUser reference object', () => {
    const result = decode({
      kind: 'currentUser',
      path: { kind: 'assignment', tableSlug: 'clients' },
    })
    expect(typeof result === 'object' && result !== null && 'kind' in result).toBe(true)
  })
})

describe('DataFilterSchema with $currentUser values', () => {
  const decode = Schema.decodeUnknownSync(DataFilterSchema)

  test('should accept filter with $currentUser scalar reference', () => {
    const result = decode({
      field: 'authorId',
      operator: 'eq',
      value: { kind: 'currentUser', path: { kind: 'scalar', name: 'id' } },
    })
    expect(result.field).toBe('authorId')
    expect(result.operator).toBe('eq')
  })

  test('should accept filter with $currentUser assignment reference and op:in', () => {
    const result = decode({
      field: 'id',
      operator: 'in',
      value: { kind: 'currentUser', path: { kind: 'assignment', tableSlug: 'clients' } },
    })
    expect(result.operator).toBe('in')
  })

  test('should accept literal-array value with op:in', () => {
    const result = decode({
      field: 'id',
      operator: 'in',
      value: ['uuid-a', 'uuid-b'],
    })
    expect(Array.isArray(result.value)).toBe(true)
  })
})

describe('DataSortSchema', () => {
  test('should accept ascending sort', () => {
    const result = Schema.decodeSync(DataSortSchema)({
      field: 'createdAt',
      direction: 'asc',
    })
    expect(result.field).toBe('createdAt')
    expect(result.direction).toBe('asc')
  })

  test('should accept descending sort', () => {
    const result = Schema.decodeSync(DataSortSchema)({
      field: 'name',
      direction: 'desc',
    })
    expect(result.direction).toBe('desc')
  })

  test('should reject invalid direction', () => {
    expect(() =>
      Schema.decodeUnknownSync(DataSortSchema)({
        field: 'name',
        direction: 'ascending',
      })
    ).toThrow()
  })
})

describe('PaginationSchema', () => {
  test('should accept valid pagination', () => {
    const result = Schema.decodeSync(PaginationSchema)({
      pageSize: 20,
      style: 'numbered',
    })
    expect(result.pageSize).toBe(20)
    expect(result.style).toBe('numbered')
  })

  test('should accept pageSize only', () => {
    const result = Schema.decodeSync(PaginationSchema)({
      pageSize: 10,
    })
    expect(result.pageSize).toBe(10)
    expect(result.style).toBeUndefined()
  })

  test('should accept all pagination styles', () => {
    for (const style of ['numbered', 'loadMore', 'infinite'] as const) {
      const result = Schema.decodeSync(PaginationSchema)({
        pageSize: 10,
        style,
      })
      expect(result.style).toBe(style)
    }
  })

  test('should reject zero pageSize', () => {
    expect(() =>
      Schema.decodeSync(PaginationSchema)({
        pageSize: 0,
      })
    ).toThrow()
  })

  test('should reject negative pageSize', () => {
    expect(() =>
      Schema.decodeSync(PaginationSchema)({
        pageSize: -5,
      })
    ).toThrow()
  })
})

describe('DataSourceSchema', () => {
  test('should accept minimal data source (table only)', () => {
    const result = Schema.decodeSync(DataSourceSchema)({
      table: 'posts',
    })
    expect(result.table).toBe('posts')
    expect(result.mode).toBeUndefined()
  })

  test('should accept list mode with full configuration', () => {
    const result = Schema.decodeSync(DataSourceSchema)({
      table: 'posts',
      fields: ['title', 'excerpt', 'author'],
      mode: 'list',
      filter: [{ field: 'status', operator: 'eq', value: 'published' }],
      sort: [{ field: 'createdAt', direction: 'desc' }],
      pagination: {
        pageSize: 10,
        style: 'numbered',
      },
    })
    expect(result.table).toBe('posts')
    expect(result.fields).toEqual(['title', 'excerpt', 'author'])
    expect(result.filter).toHaveLength(1)
    expect(result.sort).toHaveLength(1)
    expect(result.pagination?.pageSize).toBe(10)
  })

  test('should accept single mode with param', () => {
    const result = Schema.decodeSync(DataSourceSchema)({
      table: 'posts',
      mode: 'single',
      param: 'slug',
    })
    expect(result.mode).toBe('single')
    expect(result.param).toBe('slug')
  })

  test('should accept search mode with search fields', () => {
    const result = Schema.decodeSync(DataSourceSchema)({
      table: 'products',
      mode: 'search',
      searchFields: ['name', 'description'],
      limit: 20,
    })
    expect(result.mode).toBe('search')
    expect(result.searchFields).toEqual(['name', 'description'])
    expect(result.limit).toBe(20)
  })

  test('should accept a bindTo search-input binding (string), with no shared filter', () => {
    const result = Schema.decodeSync(DataSourceSchema)({
      table: 'products',
      mode: 'search',
      searchFields: ['name'],
      bindTo: 'product-search',
    })
    expect(result.bindTo).toBe('product-search')
    expect(result.sharedFilter).toBeUndefined()
  })

  test('refuses the removed targetId', () => {
    expect(() =>
      Schema.decodeUnknownSync(DataSourceSchema)(
        { table: 'runs', targetId: 'runs-grid' },
        { onExcessProperty: 'error' }
      )
    ).toThrow()
  })

  test('should accept a shared-filter binding (bindTo + sharedFilter with params subset)', () => {
    const result = Schema.decodeSync(DataSourceSchema)({
      table: 'runs',
      bindTo: 'period',
      sharedFilter: { params: ['from', 'to'] },
    })
    expect(result.bindTo).toBe('period')
    expect(result.sharedFilter?.params).toEqual(['from', 'to'])
  })

  test('should accept a shared-filter binding with no params (merge the full bag verbatim)', () => {
    const result = Schema.decodeSync(DataSourceSchema)({
      table: 'runs',
      bindTo: 'runs-filter',
      sharedFilter: {},
    })
    expect(result.bindTo).toBe('runs-filter')
    expect(result.sharedFilter).toEqual({})
  })

  test('should accept sharedFilter even without bindTo (inert, mirrors pollIntervalMs precedent)', () => {
    const result = Schema.decodeSync(DataSourceSchema)({
      table: 'runs',
      sharedFilter: { params: ['status'] },
    })
    expect(result.bindTo).toBeUndefined()
    expect(result.sharedFilter?.params).toEqual(['status'])
  })

  test('should reject a sharedFilter with an empty params array', () => {
    expect(() =>
      Schema.decodeSync(DataSourceSchema)({
        table: 'runs',
        bindTo: 'period',
        sharedFilter: { params: [] },
      })
    ).toThrow()
  })

  test('should reject empty fields array', () => {
    expect(() =>
      Schema.decodeSync(DataSourceSchema)({
        table: 'posts',
        fields: [],
      })
    ).toThrow()
  })

  test('declares neither searchEngine nor debounceMs: the engine chooses and paces the search', () => {
    for (const key of ['searchEngine', 'debounceMs']) {
      expect(() =>
        // @effect-diagnostics-next-line preferTypedSchemaDecoder:off -- the input carries a key the type does not have, which is the point
        Schema.decodeUnknownSync(DataSourceSchema, { onExcessProperty: 'error' })({
          table: 'products',
          mode: 'search',
          [key]: key === 'searchEngine' ? 'fts' : 300,
        })
      ).toThrow()
    }
  })

  test('should reject invalid mode', () => {
    expect(() =>
      Schema.decodeUnknownSync(DataSourceSchema)({
        table: 'posts',
        mode: 'batch',
      })
    ).toThrow()
  })
})

describe('DataSourceSchema without its refresh keys', () => {
  const decode = Schema.decodeUnknownSync(DataSourceSchema)

  test.each(['refreshMode', 'pollIntervalMs'])('refuses %s as an unknown key', (key) => {
    expect(() =>
      decode(
        { table: 'tasks', [key]: key === 'refreshMode' ? 'poll' : 5000 },
        {
          onExcessProperty: 'error',
        }
      )
    ).toThrow()
  })
})

describe('SharedFilterBindingSchema', () => {
  const decode = Schema.decodeUnknownSync(SharedFilterBindingSchema)

  test('should accept an empty binding (merge the publisher bag verbatim)', () => {
    const result = decode({})
    expect(result.params).toBeUndefined()
  })

  test('should accept a single-key param subset', () => {
    const result = decode({ params: ['status'] })
    expect(result.params).toEqual(['status'])
  })

  test('should accept a multi-key param subset (period bag)', () => {
    const result = decode({ params: ['from', 'to', 'granularity'] })
    expect(result.params).toEqual(['from', 'to', 'granularity'])
  })

  test('should reject an empty params array', () => {
    expect(() => decode({ params: [] })).toThrow()
  })

  test('should reject a non-string param key', () => {
    expect(() => decode({ params: [42] })).toThrow()
  })
})

describe('RouteParamRefSchema', () => {
  const decode = Schema.decodeUnknownSync(RouteParamRefSchema)

  test('decodes the typed route-parameter reference', () => {
    expect(decode({ kind: 'routeParam', name: 'group' })).toEqual({
      kind: 'routeParam',
      name: 'group',
    })
  })

  test('rejects an empty name', () => {
    expect(() => decode({ kind: 'routeParam', name: '' })).toThrow()
  })

  test('rejects the wrong discriminant', () => {
    expect(() => decode({ kind: 'currentUser', name: 'group' })).toThrow()
  })
})

describe('FilterValueSchema — route parameter branch', () => {
  const decode = Schema.decodeUnknownSync(FilterValueSchema)

  test('accepts a typed route-parameter reference as a filter value', () => {
    expect(decode({ kind: 'routeParam', name: 'owner' })).toEqual({
      kind: 'routeParam',
      name: 'owner',
    })
  })

  test('accepts the $param string template through the literal branch', () => {
    expect(decode('$param.owner')).toBe('$param.owner')
  })

  test('still accepts a $currentUser reference alongside it', () => {
    expect(decode({ kind: 'currentUser', path: { kind: 'scalar', name: 'id' } })).toEqual({
      kind: 'currentUser',
      path: { kind: 'scalar', name: 'id' },
    })
  })

  test('still accepts a plain literal', () => {
    expect(decode('published')).toBe('published')
  })
})

describe('PaginationSchema page-size ceiling', () => {
  test('accepts a page of 100 rows', () => {
    expect(Schema.decodeSync(PaginationSchema)({ pageSize: 100 }).pageSize).toBe(100)
  })

  test('refuses a page above the rows the records API serves', () => {
    expect(() => Schema.decodeSync(PaginationSchema)({ pageSize: 150 })).toThrow(
      /pageSize 150 is above the 100 rows per page/
    )
  })
})

describe('DataSourceMineSchema', () => {
  test('should join the reader row onto a binding under its alias', () => {
    const result = Schema.decodeSync(DataSourceSchema)({
      table: 'courses',
      mine: { table: 'enrolments', link: 'course', user: 'member', as: 'enrolment' },
    })
    expect(result.mine).toEqual({
      table: 'enrolments',
      link: 'course',
      user: 'member',
      as: 'enrolment',
    })
  })

  test('should require the person field, so the join never guesses whose row it reads', () => {
    expect(() =>
      Schema.decodeUnknownSync(DataSourceMineSchema)({
        table: 'enrolments',
        link: 'course',
        as: 'enrolment',
      })
    ).toThrow('user')
  })

  test('should refuse an alias that a $record reference could not spell', () => {
    expect(() =>
      Schema.decodeSync(DataSourceMineSchema)({
        table: 'completions',
        link: 'lesson',
        user: 'member',
        as: 'is done',
      })
    ).toThrow()
  })
})

describe('ViewerRowLookupSchema', () => {
  test('should accept a table, a link and a person field', () => {
    expect(
      Schema.decodeSync(ViewerRowLookupSchema)({
        table: 'completions',
        link: 'lesson',
        user: 'member',
      })
    ).toEqual({ table: 'completions', link: 'lesson', user: 'member' })
  })

  test('should refuse an empty table name', () => {
    expect(() =>
      Schema.decodeSync(ViewerRowLookupSchema)({ table: '', link: 'lesson', user: 'member' })
    ).toThrow()
  })
})
