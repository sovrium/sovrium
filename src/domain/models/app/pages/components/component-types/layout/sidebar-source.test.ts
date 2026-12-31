/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  SidebarChildrenSourceSchema,
  SidebarGroupSourceSchema,
  SidebarItemSourceSchema,
} from './sidebar-source'

const companies = {
  endpoint: '/api/tables/companies/records',
  rowsKey: 'records',
  labelKey: 'name',
  hrefTemplate: '/clients/{name}',
}

const projects = {
  endpoint: '/api/tables/projects/records',
  rowsKey: 'records',
  labelKey: 'name',
  hrefTemplate: '/projects/{name}',
}

describe('SidebarGroupSourceSchema', () => {
  const decode = Schema.decodeUnknownSync(SidebarGroupSourceSchema)

  test('decodes a flat fetched group', () => {
    expect(decode(companies).hrefTemplate).toBe('/clients/{name}')
  })

  test('takes activeMatch for every fetched entry', () => {
    expect(decode({ ...companies, activeMatch: 'prefix' }).activeMatch).toBe('prefix')
    expect(() => decode({ ...companies, activeMatch: 'fuzzy' })).toThrow()
  })

  test('takes a childrenSource whose query is filled from the parent row', () => {
    const decoded = decode({
      ...companies,
      childrenSource: { ...projects, query: { filter: 'company:{name}' } },
    })
    expect(decoded.childrenSource?.query).toEqual({ filter: 'company:{name}' })
    expect(decoded.childrenSource?.hrefTemplate).toBe('/projects/{name}')
  })

  test('refuses a childrenSource whose hrefTemplate names no row field', () => {
    expect(() =>
      decode({ ...companies, childrenSource: { ...projects, hrefTemplate: '/projects' } })
    ).toThrow()
  })
})

describe('SidebarChildrenSourceSchema', () => {
  const decode = Schema.decodeUnknownSync(SidebarChildrenSourceSchema)

  test('carries the disclosure copy of a fetched list', () => {
    const decoded = decode({ ...projects, loading: 'skeleton', emptyLabel: 'No projects yet' })
    expect(decoded.loading).toBe('skeleton')
    expect(decoded.emptyLabel).toBe('No projects yet')
  })

  test('declares no third fetched level', () => {
    expect(Object.keys(SidebarChildrenSourceSchema.fields)).not.toContain('childrenSource')
  })
})

describe('SidebarItemSourceSchema', () => {
  test('takes activeMatch and the disclosure copy, but no childrenSource', () => {
    const decoded = Schema.decodeSync(SidebarItemSourceSchema)({
      ...projects,
      activeMatch: 'prefix',
      loadingLabel: 'Loading projects…',
    })
    expect(decoded.activeMatch).toBe('prefix')
    expect(Object.keys(SidebarItemSourceSchema.fields)).not.toContain('childrenSource')
  })
})

describe('a fetched source draws an icon and a badge per row', () => {
  const decode = Schema.decodeUnknownSync(SidebarGroupSourceSchema)
  const spaces = {
    endpoint: '/api/tables/spaces/records',
    rowsKey: 'records',
    labelKey: 'name',
    hrefTemplate: '/spaces/{id}',
  }

  test('takes an icon and a badge filled from the row', () => {
    const decoded = decode({ ...spaces, icon: '{emoji}', badge: '{unreadCount}' })
    expect(decoded.icon).toBe('{emoji}')
    expect(decoded.badge).toBe('{unreadCount}')
  })

  test('takes an icon written out as a Lucide name or as one emoji', () => {
    expect(decode({ ...spaces, icon: 'message-circle' }).icon).toBe('message-circle')
    expect(decode({ ...spaces, icon: '🎨' }).icon).toBe('🎨')
    expect(decode({ ...spaces, icon: '👩‍💻' }).icon).toBe('👩‍💻')
  })

  test('refuses an icon written out that is neither a Lucide name nor one emoji', () => {
    expect(() => decode({ ...spaces, icon: 'Not an icon!' })).toThrow(/Lucide icon name/)
    expect(() => decode({ ...spaces, icon: '🎨🎨' })).toThrow(/one emoji/)
    expect(() => decode({ ...spaces, icon: '<svg/>' })).toThrow()
  })

  test('refuses a badge that names no row field', () => {
    expect(() => decode({ ...spaces, badge: 'New' })).toThrow(/\{field\} placeholder/)
  })
})
