/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { EMPTY_APP } from '@/domain/models/app/tables/empty-app-fixture'
import { CanonicalFormSchema } from '../canonical-form'
import { planForms } from '../form/mapper-service'
import {
  JOTFORM_PROPERTIES_PATH,
  JOTFORM_QUESTIONS_PATH,
  adaptJotformSnapshot,
  jotformConditions,
} from './jotform-adapter-service'

/** The pinned Jotform captures. */
const SAMPLES = join(
  import.meta.dir,
  '../../../../../scripts/baselines/import-sources/jotform/2026-10-19/samples'
)
const sample = (name: string): unknown =>
  JSON.parse(readFileSync(join(SAMPLES, name), 'utf-8')) as unknown

const snapshot = (form: string, questions: string, properties: string, ...pages: string[]) =>
  new Map<string, unknown>([
    ['raw/form.json', sample(form)],
    [JOTFORM_QUESTIONS_PATH, sample(questions)],
    [JOTFORM_PROPERTIES_PATH, sample(properties)],
    ...pages.map(
      (page, index) => [`raw/responses/page-000${String(index + 1)}.json`, sample(page)] as const
    ),
  ])

const REAL = snapshot(
  'form.real.json',
  'form-questions.real.json',
  'form-properties.real.json',
  'form-submissions-empty.real.json'
)

const SYNTHETIC = snapshot(
  'form.synthetic.json',
  'form-questions.synthetic.json',
  'form-properties.synthetic.json',
  'form-submissions.synthetic.json'
)

const decodes = (form: unknown): boolean =>
  Schema.decodeUnknownResult(CanonicalFormSchema)(form)._tag === 'Success'

describe('adaptJotformSnapshot over the real captures', () => {
  test('reads the form whose content is an object, not a list', () => {
    const form = adaptJotformSnapshot(REAL)
    expect(decodes(form)).toBe(true)
    expect(form.title).toBe('sovrium-fixture-intake')
    expect(form.sourceId).toBe('260000000000001')
    expect(form.responses).toEqual([])
  })

  test('splits the questions into pages at the page break, as the conditions name them', () => {
    const form = adaptJotformSnapshot(REAL)
    expect(form.pages.map((page) => page.sourceId)).toEqual(['page-1', 'page-2'])
    expect(form.questions.find((question) => question.title === 'Rate features')?.page).toBe(
      'page-2'
    )
  })

  test('reads the pipe-separated options of a choice question', () => {
    const plan = adaptJotformSnapshot(REAL).questions.find((question) => question.title === 'Plan')
    expect(plan?.choices?.map((choice) => choice.label)).toEqual(['Free', 'Pro', 'Team'])
  })

  test('the field a calculation fills becomes a variable named by its Jotform name', () => {
    const form = adaptJotformSnapshot(REAL)
    expect(form.variables).toEqual([{ name: 'total', kind: 'number' }])
    expect(form.questions.some((question) => question.sourceId === '7')).toBe(false)
  })

  test('reports each of the three conditions, quoting its parsed terms and actions', () => {
    const form = adaptJotformSnapshot(REAL)
    expect(form.rules.map((rule) => rule.kind)).toEqual(['other', 'other', 'other'])
    expect(form.rules.map((rule) => rule.target)).toEqual([undefined, 'total', '12'])
    expect(JSON.stringify(form.rules[2]?.raw)).toContain('"visibility":"Show"')
    expect(form.rules.every((rule) => rule.reason?.includes('not converted') === true)).toBe(true)
  })

  test('keeps the thank-you text without its HTML', () => {
    expect(adaptJotformSnapshot(REAL).thankYou?.message).toBe(
      'Thank You! Your submission has been received.'
    )
  })

  test('maps onto a form with no visibility rule and no calculation, every condition a TODO', () => {
    const plan = planForms([adaptJotformSnapshot(REAL)], { into: EMPTY_APP, maxFormId: 0 })
    const fields = plan.forms[0]?.['fields'] as readonly Record<string, unknown>[]
    expect(fields.some((field) => 'visibleWhen' in field)).toBe(false)
    expect(fields.some((field) => field['kind'] === 'calculation')).toBe(false)
    expect(plan.todo).toHaveLength(3)
    expect(plan.tables[0]?.entry['fields']).toContainEqual(
      expect.objectContaining({ name: 'total', type: 'decimal' })
    )
  })
})

describe('jotformConditions', () => {
  test('parses the JSON held in the terms and action strings, in index order', () => {
    const conditions = jotformConditions(sample('form-properties.real.json'))
    expect(conditions.map((condition) => condition.type)).toEqual(['page', 'calculation', 'field'])
    expect(conditions[1]?.actions[0]?.['equation']).toBe('[{6}*10]')
  })

  test('reads no condition from a properties document holding none', () => {
    expect(jotformConditions({ responseCode: 200, content: {} })).toEqual([])
  })
})

describe('adaptJotformSnapshot over the synthetic submissions', () => {
  test('a widget is kept as a text column and reported', () => {
    const form = adaptJotformSnapshot(SYNTHETIC)
    expect(form.rules).toContainEqual(
      expect.objectContaining({
        kind: 'other',
        target: '13',
        reason: expect.stringContaining('widget'),
      })
    )
  })

  test('reads every submission oldest first, the computed total as the variable', () => {
    const form = adaptJotformSnapshot(SYNTHETIC)
    expect(form.responses.map((response) => response.sourceId)).toEqual([
      '6100000000000000003',
      '6100000000000000002',
      '6100000000000000001',
    ])
    expect(form.responses[2]?.variables).toEqual({ total: 50 })
    expect(form.responses[2]?.answers['2']).toBe('Ada Example')
  })
})
