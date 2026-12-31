/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { COMPONENT_CSS_GROUPS } from '@/infrastructure/css/generated-css-assets.generated'
import { declaredFeatureCssTypes, FEATURE_CSS_TYPES } from './feature-css-types'
import { FORM_PART_TRIGGERS } from './form-css-parts'
import type { App } from '@/domain/models/app'

const appOf = (app: Record<string, unknown>): App =>
  ({ name: 'features', ...app }) as unknown as App
const page = (fields: Record<string, unknown>): Record<string, unknown> => ({
  path: '/',
  components: [],
  ...fields,
})
const declared = (app: Record<string, unknown>): readonly string[] =>
  [...declaredFeatureCssTypes(appOf(app))].toSorted()
/** A form of no question kind, layout or screen: the base form alone. */
const CONTACT_FORM = { id: 1, name: 'contact', submitTo: {}, fields: [] }

describe('declaredFeatureCssTypes', () => {
  test('a config switching no feature on declares none', () => {
    expect(declared({ pages: [page({})] })).toEqual([])
    expect(declared({})).toEqual([])
  })

  test('each markdown trigger declares the markdown article', () => {
    expect(declared({ pages: [page({ markdown: { content: '# Notes' } })] })).toEqual([
      'page:markdown',
    ])
    expect(
      declared({ pages: [page({ contentDir: { directory: 'content', slugFrom: 'filepath' } })] })
    ).toEqual(['page:markdown'])
    expect(declared({ pages: [page({ source: { file: 'content/About.MD' } })] })).toEqual([
      'page:markdown',
    ])
  })

  test('a source file that is not markdown declares nothing', () => {
    expect(declared({ pages: [page({ source: { file: 'public/embed.html' } })] })).toEqual([])
  })

  test('a presence page declares the presence indicator; presence: false does not', () => {
    expect(declared({ pages: [page({ presence: true })] })).toEqual(['page:presence'])
    expect(declared({ pages: [page({ presence: false })] })).toEqual([])
  })

  test('a consent block declares the consent banner', () => {
    expect(declared({ consent: { purposes: [] } })).toEqual(['page:consent'])
  })

  test('a signatures flow declares the invalid signing-link page; no flow does not', () => {
    const flow = { name: 'contract', surface: { page: 'sign' } }
    expect(
      declared({ signatures: [flow], pages: [page({ name: 'sign', path: '/sign/:token' })] })
    ).toEqual(['page:signing'])
    expect(declared({ signatures: [] })).toEqual([])
    expect(declared({ pages: [page({ name: 'sign', path: '/sign/:token' })] })).toEqual([])
  })

  test('serving organisations declares the pages to choose and open one', () => {
    const auth = { strategies: [{ type: 'emailAndPassword' }] }
    expect(declared({ auth: { ...auth, organizations: {} } })).toEqual(['page:organizations'])
    expect(declared({ auth })).toEqual([])
  })

  test('signing in from the command line declares the page approving it', () => {
    const auth = { strategies: [{ type: 'emailAndPassword' }], apiKeys: true }
    expect(declared({ auth: { ...auth, deviceAuthorization: true } })).toEqual([
      'page:device-approval',
    ])
    expect(declared({ auth })).toEqual([])
  })

  test('a forms block declares the hosted form; an empty or absent one does not', () => {
    expect(declared({ forms: [CONTACT_FORM] })).toEqual(['page:forms'])
    expect(declared({ forms: [] })).toEqual([])
    expect(declared({ pages: [page({})] })).toEqual([])
  })

  test('features combine across pages', () => {
    expect(
      declared({
        consent: { purposes: [] },
        pages: [page({ presence: true }), page({ path: '/notes', markdown: { content: '#' } })],
      })
    ).toEqual(['page:consent', 'page:markdown', 'page:presence'])
  })

  test('every declared feature is one of FEATURE_CSS_TYPES', () => {
    const all = declaredFeatureCssTypes(
      appOf({
        consent: { purposes: [] },
        forms: [CONTACT_FORM],
        signatures: [{ name: 'contract', surface: { page: 'sign' } }],
        pages: [page({ presence: true, markdown: { content: '#' } })],
      })
    )
    expect([...all].every((type) => FEATURE_CSS_TYPES.has(type))).toBe(true)
  })
})

describe('FEATURE_CSS_TYPES', () => {
  test('the generated groups name no page feature or form part outside it', () => {
    const named = COMPONENT_CSS_GROUPS.flatMap((group) => group.types).filter(
      (type) => type.startsWith('page:') || type.startsWith('form:')
    )
    expect(named.every((type) => FEATURE_CSS_TYPES.has(type))).toBe(true)
  })
})

const parts = (form: Record<string, unknown>, tables: readonly unknown[] = []) =>
  declared({ forms: [{ ...CONTACT_FORM, ...form }], tables }).filter((type) =>
    type.startsWith('form:')
  )
const standalone = (inputType: string, extra: Record<string, unknown> = {}) => ({
  fields: [{ kind: 'standalone', name: 'q', inputType, ...extra }],
})
const bound = (type: string, extra: Record<string, unknown> = {}) => ({
  form: {
    submitTo: { table: 'answers' },
    fields: [{ kind: 'table-field', column: 'q', ...extra }],
  },
  tables: [{ id: 1, name: 'answers', fields: [{ id: 1, name: 'q', type }] }],
})

describe('the form parts (ADR-059 Amendment 3)', () => {
  test('a form of text questions declares no part', () => {
    expect(parts(standalone('short-text'))).toEqual([])
    const { form, tables } = bound('single-line-text')
    expect(parts(form, tables)).toEqual([])
  })

  test('each question kind declares its part, standalone or bound', () => {
    expect(parts(standalone('scale', { scale: { preset: 'nps' } }))).toEqual(['form:scale'])
    expect(parts(standalone('matrix', { matrix: { rows: [], columns: [] } }))).toEqual([
      'form:matrix',
    ])
    expect(parts(standalone('ranking'))).toEqual(['form:ranking'])
    expect(parts(standalone('attachment'))).toEqual(['form:file'])
    expect(parts({ fields: [{ kind: 'signature', name: 'sig', label: 'Sign' }] })).toEqual([
      'form:signature',
    ])
    for (const [type, part] of [
      ['rating', 'form:rating'],
      ['single-attachment', 'form:file'],
      ['multiple-attachments', 'form:file'],
    ] as const) {
      const { form, tables } = bound(type)
      expect(parts(form, tables), type).toEqual([part])
    }
    const ranked = bound('multi-select', { ranking: true })
    expect(parts(ranked.form, ranked.tables)).toEqual(['form:ranking'])
  })

  test('a layout or a screen declares its part', () => {
    expect(parts({ layout: 'one-question' })).toEqual(['form:one-question'])
    expect(parts({ layout: 'multi-step' })).toEqual(['form:multi-step'])
    expect(parts({ availability: { closesAt: '2020-01-01T00:00:00Z' } })).toEqual(['form:closed'])
    expect(parts({ saveAndResume: { enabled: true } })).toEqual(['form:save-for-later'])
    expect(parts({ display: { welcome: {} } })).toEqual(['form:welcome'])
    expect(parts({ display: { shuffle: { questions: true } } })).toEqual([])
  })

  test('a text that may draw a list declares the text blocks part', () => {
    expect(parts({ description: 'Bring:\n- a passport' })).toEqual(['form:text-blocks'])
    expect(parts({ description: '$t:visa.intro' })).toEqual(['form:text-blocks'])
    expect(parts(standalone('short-text', { helpText: 'Where:\n1. here' }))).toEqual([
      'form:text-blocks',
    ])
    expect(parts({ description: 'One ++underlined++ line' })).toEqual([])
  })

  test("a section's list and a text's link declare the text blocks part", () => {
    const section = { kind: 'section', heading: 'Passport', description: 'Scan:\n- the photo page' }
    expect(parts({ fields: [section] })).toEqual(['form:text-blocks'])
    expect(parts({ description: 'Read the [fee list](/fees) first' })).toEqual(['form:text-blocks'])
    expect(parts(standalone('short-text', { helpText: 'See <https://example.org>' }))).toEqual([
      'form:text-blocks',
    ])
    expect(parts({ description: 'Write to <help@example.org>' })).toEqual(['form:text-blocks'])
    expect(parts({ description: 'Write to help@example.org' })).toEqual([])
  })

  test('media on a question or a section declares the media part', () => {
    const media = { type: 'image', src: '/a.avif', alt: '' }
    expect(parts({ fields: [{ kind: 'section', heading: 'Kitchen', media }] })).toEqual([
      'form:media',
    ])
    expect(parts(standalone('short-text', { media }))).toEqual(['form:media'])
    const { form, tables } = bound('single-line-text', { media })
    expect(parts(form, tables)).toEqual(['form:media'])
    expect(parts({ fields: [{ kind: 'section', heading: 'Kitchen' }] })).toEqual([])
  })

  test('an option carrying an image declares the picture choice, standalone or bound', () => {
    const options = [
      { value: 'a', label: 'A', image: '/a.avif' },
      { value: 'b', label: 'B', image: '/b.avif' },
    ]
    expect(parts(standalone('radio', { options }))).toEqual(['form:picture-choice'])
    expect(parts(standalone('multi-select', { options }))).toEqual(['form:picture-choice'])
    const { form, tables } = bound('single-select', { options })
    expect(parts(form, tables)).toEqual(['form:picture-choice'])
    expect(parts(standalone('radio', { options: [{ value: 'a', label: 'A' }] }))).toEqual([])
  })

  test('a table field whose column cannot be read declares every part', () => {
    const all = [...FEATURE_CSS_TYPES].filter((type) => type.startsWith('form:')).toSorted()
    expect(parts({ fields: [{ kind: 'table-field', column: 'q' }] })).toEqual(all)
    const { form, tables } = bound('rating')
    expect(parts({ ...form, fields: [{ kind: 'table-field', column: 'other' }] }, tables)).toEqual(
      all
    )
  })

  test('every part FEATURE_CSS_TYPES lists has a trigger, and no trigger names another', () => {
    const listed = [...FEATURE_CSS_TYPES].filter((type) => type.startsWith('form:')).toSorted()
    expect(Object.keys(FORM_PART_TRIGGERS).toSorted()).toEqual(listed)
  })
})
