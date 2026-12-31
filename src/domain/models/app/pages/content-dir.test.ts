/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ContentDirSchema } from './content-dir'

describe('ContentDirSchema', () => {
  const decode = Schema.decodeUnknownSync(ContentDirSchema)

  test('decodes a valid content dir with required fields', () => {
    const result = decode({ directory: 'content/blog', slugFrom: 'filename' })
    expect(result.directory).toBe('content/blog')
    expect(result.slugFrom).toBe('filename')
  })

  test('decodes with filepath slugFrom', () => {
    const result = decode({ directory: 'content/docs', slugFrom: 'filepath' })
    expect(result.slugFrom).toBe('filepath')
  })

  test('decodes with optional include and sort', () => {
    const result = decode({
      directory: 'content/blog',
      slugFrom: 'filename',
      include: '*.md',
      sort: { field: 'date', order: 'desc' },
    })
    expect(result.include).toBe('*.md')
    expect(result.sort?.field).toBe('date')
    expect(result.sort?.order).toBe('desc')
  })

  test('decodes nav.groupLabels mapping raw group keys to display labels', () => {
    const result = decode({
      directory: 'content/docs',
      slugFrom: 'filename',
      nav: {
        enabled: true,
        groupBy: 'category',
        groupLabels: { Guides: 'Developer Guides' },
      },
    })
    expect(result.nav?.groupLabels).toEqual({ Guides: 'Developer Guides' })
  })

  test('decodes nav without groupLabels (optional)', () => {
    const result = decode({
      directory: 'content/docs',
      slugFrom: 'filename',
      nav: { enabled: true, groupBy: 'section' },
    })
    expect(result.nav?.groupLabels).toBeUndefined()
  })

  test('rejects non-string groupLabels values', () => {
    expect(() =>
      decode({
        directory: 'content/docs',
        slugFrom: 'filename',
        nav: { enabled: true, groupBy: 'category', groupLabels: { Guides: 42 } },
      })
    ).toThrow()
  })

  test('decodes nav.collapsed to collapse group sections by default', () => {
    const result = decode({
      directory: 'content/docs',
      slugFrom: 'filename',
      nav: { enabled: true, groupBy: 'section', collapsed: true },
    })
    expect(result.nav?.collapsed).toBe(true)
  })

  test('decodes nav without collapsed (optional, defaults undefined)', () => {
    const result = decode({
      directory: 'content/docs',
      slugFrom: 'filename',
      nav: { enabled: true, groupBy: 'section' },
    })
    expect(result.nav?.collapsed).toBeUndefined()
  })

  test('rejects non-boolean collapsed value', () => {
    expect(() =>
      decode({
        directory: 'content/docs',
        slugFrom: 'filename',
        nav: { enabled: true, groupBy: 'section', collapsed: 'yes' },
      })
    ).toThrow()
  })

  test('decodes editUrl template with placeholders', () => {
    const result = decode({
      directory: 'content/docs',
      slugFrom: 'filepath',
      editUrl: 'https://github.com/acme/repo/edit/main/docs/{lang}/{slug}.md',
    })
    expect(result.editUrl).toBe('https://github.com/acme/repo/edit/main/docs/{lang}/{slug}.md')
  })

  test('decodes without editUrl (optional, defaults undefined)', () => {
    const result = decode({ directory: 'content/docs', slugFrom: 'filepath' })
    expect(result.editUrl).toBeUndefined()
  })

  test('rejects an empty editUrl string', () => {
    expect(() => decode({ directory: 'content/docs', slugFrom: 'filepath', editUrl: '' })).toThrow()
  })

  test('decodes issueUrl template with placeholders', () => {
    const result = decode({
      directory: 'content/docs',
      slugFrom: 'filepath',
      issueUrl: 'https://github.com/acme/repo/issues/new?title=Docs:%20{slug}',
    })
    expect(result.issueUrl).toBe('https://github.com/acme/repo/issues/new?title=Docs:%20{slug}')
  })

  test('decodes a bare issueUrl with no placeholders (placeholders are optional)', () => {
    const result = decode({
      directory: 'content/docs',
      slugFrom: 'filepath',
      issueUrl: 'https://github.com/acme/repo/issues/new',
    })
    expect(result.issueUrl).toBe('https://github.com/acme/repo/issues/new')
  })

  test('decodes without issueUrl (optional, defaults undefined)', () => {
    const result = decode({ directory: 'content/docs', slugFrom: 'filepath' })
    expect(result.issueUrl).toBeUndefined()
  })

  test('rejects an empty issueUrl string', () => {
    expect(() =>
      decode({ directory: 'content/docs', slugFrom: 'filepath', issueUrl: '' })
    ).toThrow()
  })

  test('decodes contributionNote as a raw per-locale note string', () => {
    const result = decode({
      directory: 'content/docs',
      slugFrom: 'filepath',
      contributionNote: 'Found a problem with this page? Edit it or open an issue.',
    })
    expect(result.contributionNote).toBe(
      'Found a problem with this page? Edit it or open an issue.'
    )
  })

  test('decodes without contributionNote (optional, defaults undefined)', () => {
    const result = decode({ directory: 'content/docs', slugFrom: 'filepath' })
    expect(result.contributionNote).toBeUndefined()
  })

  test('rejects an empty contributionNote string', () => {
    expect(() =>
      decode({ directory: 'content/docs', slugFrom: 'filepath', contributionNote: '' })
    ).toThrow()
  })

  test('decodes index naming the collection index article slug', () => {
    const result = decode({
      directory: 'content/docs',
      slugFrom: 'filepath',
      index: 'introduction',
    })
    expect(result.index).toBe('introduction')
  })

  test('decodes without index (optional, defaults undefined)', () => {
    const result = decode({ directory: 'content/docs', slugFrom: 'filepath' })
    expect(result.index).toBeUndefined()
  })

  test('rejects an empty index string', () => {
    expect(() => decode({ directory: 'content/docs', slugFrom: 'filepath', index: '' })).toThrow()
  })

  test('rejects missing directory', () => {
    expect(() => decode({ slugFrom: 'filename' })).toThrow()
  })

  test('rejects missing slugFrom', () => {
    expect(() => decode({ directory: 'content/blog' })).toThrow()
  })

  test('rejects empty directory', () => {
    expect(() => decode({ directory: '', slugFrom: 'filename' })).toThrow()
  })

  test('rejects invalid slugFrom value', () => {
    expect(() => decode({ directory: 'content', slugFrom: 'other' })).toThrow()
  })

  // ── nav.tabs (docs information architecture declared in config) ────────────

  const decodeTabs = (tabs: unknown) =>
    decode({
      directory: 'content/docs',
      slugFrom: 'filename',
      nav: { enabled: true, groupBy: 'section', tabs },
    })

  test('decodes nav.tabs declaring the docs information architecture', () => {
    const result = decodeTabs([
      { id: 'runtime', label: 'Runtime', sections: ['get-started', 'configuration'] },
      {
        id: 'tables',
        label: 'Tables',
        href: '/en/docs/tables-overview',
        sections: ['tables', 'records'],
      },
    ])
    expect(result.nav?.tabs?.map((tab) => tab.id)).toEqual(['runtime', 'tables'])
    expect(result.nav?.tabs?.[1]?.href).toBe('/en/docs/tables-overview')
    expect(result.nav?.tabs?.[0]?.sections).toEqual(['get-started', 'configuration'])
  })

  test('decodes a tab without label or href (both optional — label humanizes, href derives)', () => {
    const result = decodeTabs([{ id: 'api-reference', sections: ['api'] }])
    expect(result.nav?.tabs?.[0]?.label).toBeUndefined()
    expect(result.nav?.tabs?.[0]?.href).toBeUndefined()
    expect(result.nav?.tabs?.[0]?.id).toBe('api-reference')
  })

  test('decodes nav without tabs (optional — preserves the untabbed flat sidebar)', () => {
    const result = decode({
      directory: 'content/docs',
      slugFrom: 'filename',
      nav: { enabled: true, groupBy: 'section' },
    })
    expect(result.nav?.tabs).toBeUndefined()
  })

  test('rejects duplicate tab ids (the active-zone announcement must be unambiguous)', () => {
    expect(() =>
      decodeTabs([
        { id: 'guides', label: 'Guides', sections: ['guides-deploy'] },
        { id: 'guides', label: 'Guides Again', sections: ['guides-build'] },
      ])
    ).toThrow(/duplicate nav tab id "guides"/)
  })

  test('rejects a section claimed by two tabs (a section belongs to exactly one tab)', () => {
    expect(() =>
      decodeTabs([
        { id: 'runtime', label: 'Runtime', sections: ['get-started', 'shared'] },
        { id: 'guides', label: 'Guides', sections: ['shared', 'guides-deploy'] },
      ])
    ).toThrow(/section "shared" is claimed by more than one nav tab/)
  })

  test('rejects a tab claiming the same section twice (self-duplication is still ambiguous)', () => {
    expect(() =>
      decodeTabs([{ id: 'runtime', label: 'Runtime', sections: ['get-started', 'get-started'] }])
    ).toThrow(/section "get-started" is claimed by more than one nav tab/)
  })

  test('rejects a tab with an empty sections array (a tab owning nothing can never activate)', () => {
    expect(() => decodeTabs([{ id: 'empty', label: 'Empty', sections: [] }])).toThrow()
  })

  test('rejects an empty tabs array (declare tabs or omit the key entirely)', () => {
    expect(() => decodeTabs([])).toThrow()
  })

  test('rejects a tab with a missing id', () => {
    expect(() => decodeTabs([{ label: 'Runtime', sections: ['get-started'] }])).toThrow()
  })

  test('rejects a tab with an empty id string', () => {
    expect(() => decodeTabs([{ id: '', label: 'Runtime', sections: ['get-started'] }])).toThrow()
  })

  test('rejects a tab with a missing sections key', () => {
    expect(() => decodeTabs([{ id: 'runtime', label: 'Runtime' }])).toThrow()
  })

  test('rejects a non-string section slug', () => {
    expect(() => decodeTabs([{ id: 'runtime', sections: [42] }])).toThrow()
  })

  // ── nav.tabsPlacement / nav.search (the docs sidebar slot) ─────────────────

  const decodeNav = (nav: Record<string, unknown>) =>
    decode({ directory: 'content/docs', slugFrom: 'filename', nav: { enabled: true, ...nav } })

  const handbookTabs = [{ id: 'handbook', sections: ['basics'] }]

  test('decodes tabsPlacement sidebar beside the tabs it draws', () => {
    const result = decodeNav({ tabs: handbookTabs, tabsPlacement: 'sidebar' })
    expect(result.nav?.tabsPlacement).toBe('sidebar')
  })

  test('decodes tabsPlacement header with or without tabs', () => {
    expect(decodeNav({ tabs: handbookTabs, tabsPlacement: 'header' }).nav?.tabsPlacement).toBe(
      'header'
    )
    expect(decodeNav({ tabsPlacement: 'header' }).nav?.tabsPlacement).toBe('header')
  })

  test('leaves tabsPlacement and search absent by default', () => {
    const result = decodeNav({ tabs: handbookTabs })
    expect(result.nav?.tabsPlacement).toBeUndefined()
    expect(result.nav?.search).toBeUndefined()
  })

  test('refuses tabsPlacement sidebar without tabs, naming the missing tabs', () => {
    expect(() => decodeNav({ tabsPlacement: 'sidebar' })).toThrow(
      /tabsPlacement "sidebar" needs nav\.tabs/
    )
  })

  test('refuses an unknown tabsPlacement', () => {
    expect(() => decodeNav({ tabs: handbookTabs, tabsPlacement: 'footer' })).toThrow()
  })

  test('decodes search sidebar, which needs no tabs', () => {
    expect(decodeNav({ search: 'sidebar' }).nav?.search).toBe('sidebar')
  })

  test('refuses a boolean or unknown search place', () => {
    expect(() => decodeNav({ search: true })).toThrow()
    expect(() => decodeNav({ search: 'header' })).toThrow()
  })
})
