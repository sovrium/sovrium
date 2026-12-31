/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  buildTemplatesDocument,
  renderTemplatesJson,
  renderTemplatesText,
  templateRepositoryUrl,
} from './templates-render'
import type { TemplateCatalog } from './templates-catalog'

/** What a fixture template does, offered by no need. */
const JOBS = {
  en: { name: 'A job', does: 'Does one thing.' },
  fr: { name: 'Un travail', does: 'Fait une chose.' },
} as const

const catalog: TemplateCatalog = {
  'hello-world': {
    name: 'Hello World',
    description: 'The one-page starter.',
    category: 'starter',
    topics: ['sovrium', 'starter'],
    jobs: JOBS,
  },
  crm: {
    name: 'CRM',
    description: 'A base of linked tables.',
    category: 'tables',
    topics: ['sovrium', 'tables'],
    jobs: JOBS,
  },
  backend: {
    name: 'Backend',
    description: 'A backend with a REST API.',
    category: 'backend',
    topics: ['sovrium', 'backend', 'headless'],
    jobs: JOBS,
    headless: true,
  },
  inventory: {
    name: 'Inventory',
    description: 'Stock in linked tables.',
    category: 'tables',
    topics: ['sovrium', 'tables'],
    jobs: JOBS,
  },
}

describe('templateRepositoryUrl', () => {
  test("points at the template's directory in the Sovrium repository, at the binary's tag", () => {
    expect(templateRepositoryUrl('crm', '0.48.1')).toBe(
      'https://github.com/sovrium/sovrium/tree/v0.48.1/src/templates/crm'
    )
    expect(templateRepositoryUrl('registrations', '1.2.3')).toBe(
      'https://github.com/sovrium/sovrium/tree/v1.2.3/src/templates/registrations'
    )
  })

  test('treats the starter like every other template', () => {
    expect(templateRepositoryUrl('hello-world', '1.2.3')).toBe(
      'https://github.com/sovrium/sovrium/tree/v1.2.3/src/templates/hello-world'
    )
  })
})

describe('buildTemplatesDocument', () => {
  test('carries the envelope and eleven keys per row, in catalogue order', () => {
    const document = buildTemplatesDocument(catalog, '1.2.3')
    expect(document.format).toBe('sovrium-templates')
    expect(document.schemaVersion).toBe(1)
    expect(document.engine).toBe('1.2.3')
    expect(document.templates.map((row) => row.slug)).toEqual([
      'hello-world',
      'crm',
      'backend',
      'inventory',
    ])
    expect(document.templates[0]).toEqual({
      slug: 'hello-world',
      name: 'Hello World',
      description: 'The one-page starter.',
      category: 'starter',
      topics: ['sovrium', 'starter'],
      headless: false,
      repository: 'https://github.com/sovrium/sovrium/tree/v1.2.3/src/templates/hello-world',
      archetype: null,
      importFrom: [],
      replaces: [],
      jobs: { need: null, en: JOBS.en, fr: JOBS.fr },
    })
    expect(document.templates[2]?.headless).toBe(true)
    expect(document.templates[2]?.repository).toBe(
      'https://github.com/sovrium/sovrium/tree/v1.2.3/src/templates/backend'
    )
  })

  test('carries archetype, importFrom, replaces and jobs from the entry, and never what only init or the desktop app reads', () => {
    const document = buildTemplatesDocument(
      {
        crm: {
          name: 'CRM',
          description: 'A base of linked tables.',
          category: 'tables',
          topics: ['sovrium', 'airtable'],
          archetype: 'tables-base',
          importFrom: ['airtable'],
          replaces: ['crm', 'content-calendar'],
          formerly: ['airtable'],
          ready: true,
          bringIn: '/bring-in',
          jobs: { need: 'sell', ...JOBS },
        },
      },
      '1.2.3'
    )
    expect(document.templates[0]).toMatchObject({
      slug: 'crm',
      archetype: 'tables-base',
      importFrom: ['airtable'],
      replaces: ['crm', 'content-calendar'],
      jobs: { need: 'sell', en: JOBS.en, fr: JOBS.fr },
      repository: 'https://github.com/sovrium/sovrium/tree/v1.2.3/src/templates/crm',
    })
    expect(Object.keys(document.templates[0] ?? {}).toSorted()).toEqual([
      'archetype',
      'category',
      'description',
      'headless',
      'importFrom',
      'jobs',
      'name',
      'replaces',
      'repository',
      'slug',
      'topics',
    ])
  })

  test('renders as one parseable document ending with a newline', () => {
    const text = renderTemplatesJson(catalog, '1.2.3')
    expect(text.endsWith('}\n')).toBe(true)
    expect(JSON.parse(text)).toEqual(buildTemplatesDocument(catalog, '1.2.3'))
  })
})

describe('renderTemplatesText', () => {
  const text = renderTemplatesText(catalog)

  test('groups by category in the order the catalogue first names each', () => {
    expect(text.indexOf('starter\n')).toBeLessThan(text.indexOf('tables\n'))
    expect(text.indexOf('tables\n')).toBeLessThan(text.indexOf('backend\n'))
    expect(text.indexOf('  inventory —')).toBeLessThan(text.indexOf('backend\n'))
  })

  test('prints slug — name: description, marking only headless templates', () => {
    expect(text).toContain('  hello-world — Hello World: The one-page starter.\n')
    expect(text).toContain('  backend — Backend: A backend with a REST API. (headless)\n')
    expect(text.split('\n').filter((line) => line.includes('(headless)'))).toHaveLength(1)
  })

  test('closes with how to scaffold one', () => {
    expect(text.trimEnd().endsWith('Scaffold one: sovrium init <dir> --template <slug>')).toBe(true)
  })
})
