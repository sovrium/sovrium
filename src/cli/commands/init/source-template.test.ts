/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  chooseSourceTemplate,
  isTemplateUnnamed,
  TEMPLATE_UNNAMED,
  templatesReceiving,
} from '@/cli/commands/init/source-template'
import { findFetchSource, type ImportFetchSource } from '@/domain/models/import/import-source'
import type { TemplateCatalog } from '@/cli/commands/templates-catalog'

const entry = {
  description: 'A template.',
  category: 'data',
  topics: ['data'],
  jobs: {
    en: { name: 'Data', does: 'Keeps data.' },
    fr: { name: 'Données', does: 'Garde des données.' },
  },
} as const

/** One template per archetype, plus the starter, which declares none. */
const CATALOG: TemplateCatalog = {
  'hello-world': { ...entry, name: 'Hello' },
  bases: { ...entry, name: 'Bases', archetype: 'tables-base', importFrom: ['airtable'] },
  stock: { ...entry, name: 'Stock', archetype: 'tables-base', formerly: ['inventory'] },
  surveys: { ...entry, name: 'Surveys', archetype: 'forms', importFrom: ['typeform'] },
  requests: { ...entry, name: 'Requests', archetype: 'forms' },
  workflows: { ...entry, name: 'Workflows', archetype: 'automations', importFrom: ['n8n'] },
  scenarios: { ...entry, name: 'Scenarios', archetype: 'automations', importFrom: ['make'] },
  wiki: { ...entry, name: 'Wiki', archetype: 'none', importFrom: ['notion'] },
  'second-bases': { ...entry, name: 'More', archetype: 'tables-base', importFrom: ['airtable'] },
}

const sourceOf = (uri: string): ImportFetchSource => {
  const source = findFetchSource(uri)
  if (source === undefined) throw new Error(`${uri} is not a fetch source`)
  return source
}

const AIRTABLE = sourceOf('airtable:appX9kQ2vLmN7')
const TYPEFORM = sourceOf('typeform:abc123XY')
const NOTION = sourceOf('notion:0a1b2c')
const NOT_GIVEN = { given: false } as const
const named = (value: string) => ({ given: true, value })

describe('templatesReceiving', () => {
  test('a tool that brings tables goes anywhere but the automation templates and the starter', () => {
    expect(templatesReceiving(CATALOG, AIRTABLE)).toEqual([
      'bases',
      'stock',
      'surveys',
      'requests',
      'wiki',
      'second-bases',
    ])
  })

  test('a tool that brings tables and automations is placed by its tables', () => {
    expect(templatesReceiving(CATALOG, sourceOf('webflow:site1'))).toEqual(
      templatesReceiving(CATALOG, AIRTABLE)
    )
  })

  test('a tool that brings only forms goes into the form templates', () => {
    expect(templatesReceiving(CATALOG, TYPEFORM)).toEqual(['surveys', 'requests'])
  })

  test('a tool that brings only automations goes into the automation templates', () => {
    expect(templatesReceiving(CATALOG, sourceOf('n8n:flows.example.com'))).toEqual([
      'workflows',
      'scenarios',
    ])
    expect(templatesReceiving(CATALOG, sourceOf('make:eu1/42'))).toEqual(['workflows', 'scenarios'])
  })

  test('a template that lists the tool always receives it, whatever it is built on', () => {
    const catalog: TemplateCatalog = {
      ...CATALOG,
      workflows: { ...entry, name: 'W', archetype: 'automations', importFrom: ['typeform'] },
    }
    expect(templatesReceiving(catalog, TYPEFORM)).toEqual(['surveys', 'requests', 'workflows'])
  })
})

describe('chooseSourceTemplate without --template', () => {
  test('picks the first entry, in gallery order, whose importFrom lists the tool, and says so', () => {
    const choice = chooseSourceTemplate(CATALOG, AIRTABLE, NOT_GIVEN)
    expect(choice).toMatchObject({ _tag: 'Chosen', template: { slug: 'bases', pages: true } })
    const notice = choice._tag === 'Chosen' ? choice.notice : undefined
    expect(notice).toContain('bases')
    expect(notice).toContain('--template <name>')
    expect(notice).toContain('sovrium templates')
  })

  test('a default not built on tables gets no page per table', () => {
    expect(chooseSourceTemplate(CATALOG, TYPEFORM, NOT_GIVEN)).toMatchObject({
      template: { slug: 'surveys', pages: false },
    })
    expect(chooseSourceTemplate(CATALOG, NOTION, NOT_GIVEN)).toMatchObject({
      template: { slug: 'wiki', pages: false },
    })
  })

  test('refuses when no template lists the tool, listing those that can receive it', () => {
    const choice = chooseSourceTemplate(CATALOG, sourceOf('tally:abc'), NOT_GIVEN)
    expect(choice).toMatchObject({
      _tag: 'Refused',
      headline: 'No template is built for tally yet, so nothing was written.',
    })
    expect(choice._tag === 'Refused' && choice.guidance).toContain('surveys, requests')
  })
})

describe('chooseSourceTemplate with --template', () => {
  test('writes a page per table in a template the tool was not built for', () => {
    for (const slug of ['stock', 'requests', 'wiki']) {
      expect(chooseSourceTemplate(CATALOG, AIRTABLE, named(slug))).toEqual({
        _tag: 'Chosen',
        template: { slug, pages: true },
        notice: undefined,
      })
    }
  })

  test('naming the default keeps its page rule, with no notice', () => {
    expect(chooseSourceTemplate(CATALOG, NOTION, named('wiki'))).toEqual({
      _tag: 'Chosen',
      template: { slug: 'wiki', pages: false },
      notice: undefined,
    })
  })

  test('forms bring no table of their own, so another form template gets no page either', () => {
    expect(chooseSourceTemplate(CATALOG, TYPEFORM, named('requests'))).toMatchObject({
      template: { slug: 'requests', pages: false },
    })
  })

  test('a former name opens the renamed template, with the rename notice', () => {
    const choice = chooseSourceTemplate(CATALOG, AIRTABLE, named('inventory'))
    expect(choice).toMatchObject({ _tag: 'Chosen', template: { slug: 'stock', pages: true } })
    expect(choice._tag === 'Chosen' && choice.notice).toContain('"inventory" is now named "stock"')
  })

  test('refuses a template with no place for the data, naming it, the tool and those that fit', () => {
    expect(chooseSourceTemplate(CATALOG, AIRTABLE, named('workflows'))).toEqual({
      _tag: 'Refused',
      headline: 'The workflows template has no place for airtable data, so nothing was written.',
      detail: ['airtable brings tables, and this template is not built to hold them.'],
      guidance:
        'Pass --template <name> with a template that can receive airtable data:\n' +
        '  bases, stock, surveys, requests, wiki, second-bases',
    })
  })

  test('refuses an unfit template asked for by a former name, naming both', () => {
    expect(chooseSourceTemplate(CATALOG, TYPEFORM, named('inventory'))).toMatchObject({
      _tag: 'Refused',
      headline:
        'The inventory (now stock) template has no place for typeform data, so nothing was written.',
      detail: [
        'typeform brings forms and their answers, and this template is not built to hold them.',
      ],
    })
  })

  test('refuses an unknown name and a GitHub repository, naming what was asked', () => {
    for (const name of ['stock-room', 'northwind-traders/stock-room']) {
      expect(chooseSourceTemplate(CATALOG, AIRTABLE, named(name))).toMatchObject({
        _tag: 'Refused',
        headline: `No bundled template is named "${name}", so nothing was written.`,
      })
    }
  })

  test('refuses a --template with no name instead of taking the default', () => {
    for (const unnamed of [{ given: true }, named('')]) {
      const choice = chooseSourceTemplate(CATALOG, AIRTABLE, unnamed)
      expect(choice).toMatchObject({
        _tag: 'Refused',
        headline: '--template was given no name, so nothing was written.',
        detail: ['sovrium templates lists the names it takes.'],
      })
      expect(choice._tag === 'Refused' && choice.guidance).toContain('bases, stock')
    }
  })
})

describe('a --template given no name', () => {
  test('is one with no value or a blank one, never one left out', () => {
    expect(isTemplateUnnamed({ given: true })).toBe(true)
    expect(isTemplateUnnamed(named(' '))).toBe(true)
    expect(isTemplateUnnamed(named('stock'))).toBe(false)
    expect(isTemplateUnnamed(NOT_GIVEN)).toBe(false)
  })

  test('is told where the names are listed', () => {
    expect(TEMPLATE_UNNAMED.detail.join(' ')).toContain('sovrium templates')
  })
})
