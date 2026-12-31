/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  aliasForRepository,
  renderRenameNotice,
  renderRepositoryHint,
  resolveTemplateSlug,
} from './template-aliases'
import type { TemplateCatalog } from '@/cli/commands/templates-catalog'

const entry = (
  name: string,
  lists: { readonly replaces?: readonly string[]; readonly formerly?: readonly string[] } = {}
) => ({
  name,
  description: `${name}.`,
  category: 'tables',
  topics: ['x'] as const,
  jobs: { en: { name, does: `${name}.` }, fr: { name, does: `${name}.` } },
  ...lists,
})

const CATALOG: TemplateCatalog = {
  'hello-world': entry('Hello world'),
  crm: entry('CRM', {
    replaces: ['content-calendar'],
    formerly: ['airtable', 'airtable-alternative'],
  }),
  projects: entry('Projects', {
    replaces: ['docs-site', 'blog'],
    formerly: ['notion'],
  }),
  website: entry('Website', { replaces: ['blog'] }),
}

describe('resolveTemplateSlug', () => {
  test('a live slug resolves to itself', () => {
    expect(resolveTemplateSlug(CATALOG, 'crm')).toEqual({
      slug: 'crm',
    })
    expect(resolveTemplateSlug(CATALOG, 'hello-world')).toEqual({ slug: 'hello-world' })
  })

  test('a former name resolves to the template it was renamed to, and says so', () => {
    expect(resolveTemplateSlug(CATALOG, 'airtable')).toEqual({
      slug: 'crm',
      renamedFrom: 'airtable',
    })
    expect(resolveTemplateSlug(CATALOG, 'notion')).toEqual({
      slug: 'projects',
      renamedFrom: 'notion',
    })
  })

  test('a name a replaces list still holds is an unknown name, never redirected', () => {
    expect(resolveTemplateSlug(CATALOG, 'content-calendar')).toBeUndefined()
    expect(resolveTemplateSlug(CATALOG, 'blog')).toBeUndefined()
  })

  test('an unknown name resolves to nothing', () => {
    expect(resolveTemplateSlug(CATALOG, 'no-such-template')).toBeUndefined()
    expect(resolveTemplateSlug(CATALOG, 'webflow')).toBeUndefined()
    expect(resolveTemplateSlug(CATALOG, 'toString')).toBeUndefined()
  })
})

describe('aliasForRepository', () => {
  test("a live slug's old -template address opens that bundled template", () => {
    expect(aliasForRepository(CATALOG, 'sovrium/hello-world-template')).toEqual({
      name: 'hello-world',
      slug: 'hello-world',
    })
    expect(aliasForRepository(CATALOG, 'sovrium/crm-template')).toEqual({
      name: 'crm',
      slug: 'crm',
    })
  })

  test("a former name's old -template address opens the renamed template", () => {
    expect(aliasForRepository(CATALOG, 'sovrium/airtable-template')).toEqual({
      name: 'airtable',
      slug: 'crm',
    })
    expect(aliasForRepository(CATALOG, 'sovrium/airtable-alternative-template')).toEqual({
      name: 'airtable-alternative',
      slug: 'crm',
    })
  })

  test('the address of a retired name is a remote reference like any unknown name', () => {
    expect(aliasForRepository(CATALOG, 'sovrium/content-calendar-template')).toBeUndefined()
  })

  test('the gh: and https forms, a .git suffix and a #ref are the same alias', () => {
    for (const reference of [
      'gh:sovrium/airtable-template',
      'https://github.com/sovrium/airtable-template',
      'https://github.com/sovrium/airtable-template.git',
      'Sovrium/airtable-template/',
      'sovrium/airtable-template#v2',
    ]) {
      expect(aliasForRepository(CATALOG, reference)?.slug, reference).toBe('crm')
    }
  })

  test('a bare repository name, another owner and an unknown name stay remote references', () => {
    expect(aliasForRepository(CATALOG, 'sovrium/crm')).toBeUndefined()
    expect(
      aliasForRepository(CATALOG, 'https://github.com/sovrium/airtable-alternative')
    ).toBeUndefined()
    expect(aliasForRepository(CATALOG, 'someone/airtable-template')).toBeUndefined()
    expect(aliasForRepository(CATALOG, 'sovrium/unknown-template')).toBeUndefined()
    expect(aliasForRepository(CATALOG, 'sovrium/airtable')).toBeUndefined()
    expect(aliasForRepository(CATALOG, 'airtable')).toBeUndefined()
  })
})

describe('renderRepositoryHint', () => {
  test('the hint says to use --template <slug> and names no repository', () => {
    const hint = renderRepositoryHint('crm')
    expect(hint).toContain('use --template crm.')
    expect(hint).not.toMatch(/github|sovrium\/|\w-template/)
  })
})

describe('renderRenameNotice', () => {
  test('the notice names both names, the flag to pass and when the old name stops', () => {
    expect(renderRenameNotice('airtable', 'crm')).toBe(
      '"airtable" is now named "crm", so this scaffolds crm. ' +
        'Use --template crm: the old name stops working at the next minor release.'
    )
  })
})
