/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isArchivedRecord, resolveSidebarEntries, substituteRecordVars } from './sidebar-filter'

/** The address a sidebar entry links to when its record names `website` as its address. */
const entryOf = (href: string, record: Readonly<Record<string, unknown>>) =>
  resolveSidebarEntries([{ id: 'p1', name: 'Alpha', ...record }], {
    label: '$record.name',
    href,
  })[0]

const hrefOf = (website: unknown): string | undefined =>
  resolveSidebarEntries([{ id: 'p1', name: 'Alpha', website }], {
    label: '$record.name',
    href: '$record.website',
  })[0]?.href

describe('sidebar-filter', () => {
  describe('substituteRecordVars', () => {
    test('substitutes a single $record.<field> placeholder', () => {
      expect(substituteRecordVars('$record.name', { name: 'Alpha' })).toBe('Alpha')
    })

    test('substitutes multiple placeholders with mixed literals', () => {
      expect(substituteRecordVars('/portal/projects/$record.id', { id: 'p1' })).toBe(
        '/portal/projects/p1'
      )
    })

    test('coerces non-string values to strings', () => {
      expect(substituteRecordVars('$record.count', { count: 42 })).toBe('42')
      expect(substituteRecordVars('$record.flag', { flag: true })).toBe('true')
    })

    test('renders missing fields as empty string', () => {
      expect(substituteRecordVars('label=$record.missing', {})).toBe('label=')
    })

    test('treats null as missing (empty string)', () => {
      expect(substituteRecordVars('$record.value', { value: null })).toBe('')
    })

    test('leaves non-matching text untouched', () => {
      expect(substituteRecordVars('plain text', { id: 'x' })).toBe('plain text')
    })
  })

  describe('isArchivedRecord', () => {
    test('returns false when archivedField is undefined', () => {
      expect(isArchivedRecord({ archived: true }, undefined)).toBe(false)
    })

    test('returns false when the field is missing', () => {
      expect(isArchivedRecord({}, 'archived')).toBe(false)
    })

    test('treats boolean true as archived', () => {
      expect(isArchivedRecord({ archived: true }, 'archived')).toBe(true)
    })

    test('treats boolean false as not archived', () => {
      expect(isArchivedRecord({ archived: false }, 'archived')).toBe(false)
    })

    test('treats Postgres "t"/"f" string serializations correctly', () => {
      expect(isArchivedRecord({ archived: 't' }, 'archived')).toBe(true)
      expect(isArchivedRecord({ archived: 'f' }, 'archived')).toBe(false)
      expect(isArchivedRecord({ archived: 'true' }, 'archived')).toBe(true)
      expect(isArchivedRecord({ archived: 'false' }, 'archived')).toBe(false)
    })

    test('treats numeric 0/1 correctly', () => {
      expect(isArchivedRecord({ archived: 0 }, 'archived')).toBe(false)
      expect(isArchivedRecord({ archived: 1 }, 'archived')).toBe(true)
    })

    test('treats null/undefined as not archived', () => {
      expect(isArchivedRecord({ archived: null }, 'archived')).toBe(false)
      expect(isArchivedRecord({ archived: undefined }, 'archived')).toBe(false)
    })
  })

  describe('resolveSidebarEntries', () => {
    const template = {
      label: '$record.name',
      href: '/portal/projects/$record.id',
    }

    test('resolves one entry per record with substituted label/href', () => {
      const records = [
        { id: 'p1', name: 'Alpha' },
        { id: 'p2', name: 'Beta' },
      ]
      const entries = resolveSidebarEntries(records, template)
      expect(entries).toHaveLength(2)
      expect(entries[0]).toEqual({
        recordId: 'p1',
        label: 'Alpha',
        href: '/portal/projects/p1',
        active: false,
      })
      expect(entries[1]?.label).toBe('Beta')
    })

    test('drops archived records when archivedField is set', () => {
      const records = [
        { id: 'p1', name: 'Alpha', archived: false },
        { id: 'p2', name: 'Beta', archived: true },
      ]
      const entries = resolveSidebarEntries(records, { ...template, archivedField: 'archived' })
      expect(entries).toHaveLength(1)
      expect(entries[0]?.recordId).toBe('p1')
    })

    test('keeps all records when archivedField is omitted', () => {
      const records = [
        { id: 'p1', name: 'Alpha', archived: false },
        { id: 'p2', name: 'Beta', archived: true },
      ]
      const entries = resolveSidebarEntries(records, template)
      expect(entries).toHaveLength(2)
    })

    test('marks the entry whose id matches activeRecordId', () => {
      const records = [
        { id: 'p1', name: 'Alpha' },
        { id: 'p2', name: 'Beta' },
      ]
      const entries = resolveSidebarEntries(records, template, { activeRecordId: 'p2' })
      expect(entries[0]?.active).toBe(false)
      expect(entries[1]?.active).toBe(true)
    })

    test('links an entry to a path on this site or a web address the record names', () => {
      expect(hrefOf('/portal/projects/p1?tab=files')).toBe('/portal/projects/p1?tab=files')
      expect(hrefOf('https://partner.example/a')).toBe('https://partner.example/a')
      expect(hrefOf('projects/p1')).toBe('projects/p1')
    })

    test.each([
      "javascript:document.title='x'",
      'JavaScript:void(0)',
      'java\tscript:void(0)',
      ' javascript:void(0)',
      'data:text/html,<p>x</p>',
      'vbscript:msgbox(1)',
      'blob:https://app.example/1',
      'file:///etc/hosts',
      'mailto:a@example.com',
      '//elsewhere.example/a',
      '/\\elsewhere.example/a',
    ])('never links an entry to %p', (website) => {
      const [entry] = resolveSidebarEntries([{ id: 'p1', name: 'Alpha', website }], {
        label: '$record.name',
        href: '$record.website',
      })
      expect(entry).toEqual({ recordId: 'p1', label: 'Alpha', href: '#', active: false })
    })

    test('an address its record holds on another site opens apart from the app', () => {
      expect(entryOf('$record.website', { website: 'https://partner.example/a' })).toEqual({
        recordId: 'p1',
        label: 'Alpha',
        href: 'https://partner.example/a',
        active: false,
        apart: true,
      })
      expect(entryOf('$record.website', { website: '/portal/handbook' })?.apart).toBeUndefined()
      expect(entryOf('https://partner.example/$record.id', {})?.apart).toBeUndefined()
    })

    test.each([
      '/api/tables/projects/records',
      '/assets/app.js',
      '../api/x',
      'a/../../b',
      '%2e%2e/a',
    ])('never links an entry to %p, held whole by its record', (website) => {
      expect(entryOf('$record.website', { website })?.href).toBe('#')
    })

    test('a value inside a path the href writes is one segment of it', () => {
      expect(entryOf('/portal/teams/$record.slug', { slug: 'field sales' })?.href).toBe(
        '/portal/teams/field%20sales'
      )
      expect(entryOf('/portal/teams/$record.slug', { slug: 'sales/north' })?.href).toBe('#')
      expect(entryOf('teams/$record.slug', { slug: 'north' })?.href).toBe('teams/north')
      expect(entryOf('teams/$record.slug', { slug: '..' })?.href).toBe('#')
    })

    test('mailto: and tel: lead to the one address a value holds when the href writes them', () => {
      expect(entryOf('mailto:$record.email', { email: 'a@example.com?subject=Hi' })?.href).toBe(
        'mailto:a%40example.com%3Fsubject%3DHi'
      )
      expect(entryOf('tel:$record.phone', { phone: '+33123' })?.href).toBe('tel:+33123')
      expect(entryOf('mailto:$record.email', {})?.href).toBe('#')
    })

    test('returns empty list when records is empty', () => {
      expect(resolveSidebarEntries([], template)).toEqual([])
    })

    test('honours custom idField', () => {
      const records = [{ slug: 's1', name: 'Alpha' }]
      const entries = resolveSidebarEntries(records, template, { idField: 'slug' })
      expect(entries[0]?.recordId).toBe('s1')
    })

    test('does not mark anything active when activeRecordId is empty', () => {
      const records = [{ id: 'p1', name: 'Alpha' }]
      const entries = resolveSidebarEntries(records, template, { activeRecordId: '' })
      expect(entries[0]?.active).toBe(false)
    })
  })
})
