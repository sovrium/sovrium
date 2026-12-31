/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  decodeTemplateCatalog,
  isHeadlessEntry,
  readEmbeddedTemplateCatalog,
  templateForImportTool,
} from './templates-catalog'
import { TEMPLATE_NEEDS } from './templates-needs'
import type { TemplateCatalog, TemplateCatalogEntry } from './templates-catalog'

const decode = (value: unknown) =>
  Effect.runSync(Effect.result(decodeTemplateCatalog(JSON.stringify(value))))

const entry: TemplateCatalogEntry = {
  name: 'Hello World',
  description: 'The one-page starter.',
  category: 'starter',
  topics: ['sovrium', 'starter'],
  jobs: {
    en: { name: 'Blank page', does: 'Start from one page.' },
    fr: { name: 'Page vierge', does: 'Pars d’une seule page.' },
  },
}

describe('decodeTemplateCatalog', () => {
  test('decodes a well-formed catalogue and keeps its key order', () => {
    const outcome = decode({ zeta: entry, alpha: { ...entry, headless: true } })
    expect(outcome._tag).toBe('Success')
    if (outcome._tag === 'Success') {
      expect(Object.keys(outcome.success)).toEqual(['zeta', 'alpha'])
      expect(outcome.success['alpha']?.headless).toBe(true)
    }
  })

  test.each([
    ['a missing name', { ...entry, name: undefined }],
    ['an empty description', { ...entry, description: '' }],
    ['a missing category', { ...entry, category: undefined }],
    ['empty topics', { ...entry, topics: [] }],
    ['a non-boolean headless', { ...entry, headless: 'yes' }],
    ['an unknown archetype', { ...entry, archetype: 'crm' }],
    ['an importFrom tool sovrium import does not read', { ...entry, importFrom: ['salesforce'] }],
    ['an importFrom that is not a list', { ...entry, importFrom: 'airtable' }],
    ['an empty replaced name', { ...entry, replaces: [''] }],
    ['an empty former name', { ...entry, formerly: [''] }],
    ['a ready mark that is not true', { ...entry, ready: false }],
    ['an import page that is no path', { ...entry, bringIn: 'clients' }],
    ['no jobs', { ...entry, jobs: undefined }],
    ['a need outside the list', { ...entry, jobs: { ...entry.jobs, need: 'shop' } }],
    ['jobs with no French', { ...entry, jobs: { en: entry.jobs.en } }],
    ['an empty job name', { ...entry, jobs: { ...entry.jobs, en: { name: '', does: 'Does.' } } }],
    ['a job with no sentence', { ...entry, jobs: { ...entry.jobs, fr: { name: 'Page' } } }],
  ])('refuses an entry with %s', (_label, bad) => {
    const outcome = decode({ hello: bad })
    expect(outcome._tag).toBe('Failure')
    if (outcome._tag === 'Failure') expect(outcome.failure.message).toContain('does not decode')
  })

  test('decodes archetype, importFrom, replaces and formerly when an entry declares them', () => {
    const outcome = decode({
      crm: {
        ...entry,
        archetype: 'tables-base',
        importFrom: ['airtable'],
        replaces: ['content-calendar'],
        formerly: ['airtable', 'airtable-alternative'],
      },
      'order-management': {
        ...entry,
        archetype: 'none',
        importFrom: ['retool-database', 'retool-workflows', 'retool-classic'],
      },
    })
    expect(outcome._tag).toBe('Success')
    if (outcome._tag !== 'Success') return
    expect(outcome.success.crm?.archetype).toBe('tables-base')
    expect(outcome.success.crm?.replaces).toEqual(['content-calendar'])
    expect(outcome.success.crm?.formerly).toEqual(['airtable', 'airtable-alternative'])
    expect(outcome.success['order-management']?.importFrom).toHaveLength(3)
    expect(outcome.success['order-management']?.replaces).toBeUndefined()
    expect(outcome.success['order-management']?.formerly).toBeUndefined()
  })

  test('decodes the ready mark and the import page when an entry declares them', () => {
    const outcome = decode({ crm: { ...entry, ready: true, bringIn: '/bring-in' }, blank: entry })
    expect(outcome._tag).toBe('Success')
    if (outcome._tag !== 'Success') return
    expect(outcome.success.crm).toMatchObject({ ready: true, bringIn: '/bring-in' })
    expect(Object.keys(outcome.success.blank ?? {})).not.toContain('ready')
    expect(Object.keys(outcome.success.blank ?? {})).not.toContain('bringIn')
  })

  test.each([['tables-base'], ['automations'], ['forms'], ['none']])(
    'accepts the %s archetype',
    (archetype) => {
      expect(decode({ hello: { ...entry, archetype } })._tag).toBe('Success')
    }
  )

  test.each(TEMPLATE_NEEDS.map((need) => [need]))('accepts the %s need', (need) => {
    const outcome = decode({ hello: { ...entry, jobs: { ...entry.jobs, need } } })
    expect(outcome._tag).toBe('Success')
    if (outcome._tag === 'Success') expect(outcome.success['hello']?.jobs.need).toBe(need)
  })

  test('the needs are the closed list, in gallery order', () => {
    expect(TEMPLATE_NEEDS).toEqual([
      'sell',
      'hire',
      'plan',
      'collect-answers',
      'keep-track',
      'automate',
      'publish',
    ])
  })

  test('refuses text that is not JSON', () => {
    const outcome = Effect.runSync(Effect.result(decodeTemplateCatalog('{ not json')))
    expect(outcome._tag).toBe('Failure')
    if (outcome._tag === 'Failure') expect(outcome.failure.message).toContain('is not JSON')
  })
})

describe('isHeadlessEntry', () => {
  test('the flag decides when present', () => {
    expect(isHeadlessEntry({ ...entry, headless: true })).toBe(true)
    expect(isHeadlessEntry({ ...entry, topics: ['headless'], headless: false })).toBe(false)
  })

  test('falls back to the headless topic when the flag is absent', () => {
    expect(isHeadlessEntry({ ...entry, topics: ['api', 'headless'] })).toBe(true)
    expect(isHeadlessEntry(entry)).toBe(false)
  })
})

describe('readEmbeddedTemplateCatalog', () => {
  // Headless stays a catalogue shape (the flag tests above hold it on a fixture),
  // but every shipped template serves pages a person browses.
  test('decodes the embedded catalogue, with no shipped template headless', () => {
    const catalog = Effect.runSync(readEmbeddedTemplateCatalog)
    const headless = Object.entries(catalog)
      .filter(([, value]) => isHeadlessEntry(value))
      .map(([slug]) => slug)
    expect(Object.keys(catalog)[0]).toBe('hello-world')
    expect(headless).toEqual([])
    expect(catalog['hello-world']?.jobs.need).toBeUndefined()
    expect(catalog['hello-world']?.jobs.en.name.length).toBeGreaterThan(0)
  })
})

describe('templateForImportTool', () => {
  const catalog: TemplateCatalog = {
    'hello-world': entry,
    crm: { ...entry, archetype: 'tables-base', importFrom: ['airtable'] },
    'order-management': {
      ...entry,
      archetype: 'none',
      importFrom: ['retool-database', 'retool-workflows', 'retool-classic'],
    },
    'second-airtable': { ...entry, importFrom: ['airtable'] },
  }

  test('names the template whose importFrom holds the tool', () => {
    expect(templateForImportTool(catalog, 'retool-workflows')).toBe('order-management')
  })

  test('takes the first in gallery order when two declare the tool', () => {
    expect(templateForImportTool(catalog, 'airtable')).toBe('crm')
  })

  test('is undefined when no template declares the tool', () => {
    expect(templateForImportTool(catalog, 'typeform')).toBeUndefined()
  })
})
