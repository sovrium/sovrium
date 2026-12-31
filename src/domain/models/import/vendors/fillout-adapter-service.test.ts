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
import { CanonicalFormSchema } from '../canonical-form'
import { adaptFilloutSnapshot, isFilloutForm } from './fillout-adapter-service'
import { isTallyForm } from './tally-adapter-service'
import { isTypeformForm } from './typeform-adapter-service'

/** The pinned Fillout captures. */
const SAMPLES = join(
  import.meta.dir,
  '../../../../../scripts/baselines/import-sources/fillout/2026-10-19/samples'
)
const sample = (name: string): unknown =>
  JSON.parse(readFileSync(join(SAMPLES, name), 'utf-8')) as unknown

const REAL = sample('form.real.json')
const SYNTHETIC = sample('form.synthetic.json')

const snapshot = (form: unknown, ...pages: unknown[]) =>
  new Map<string, unknown>([
    ['raw/form.json', form],
    ...pages.map(
      (page, index) => [`raw/responses/page-000${String(index + 1)}.json`, page] as const
    ),
  ])

const decodes = (form: unknown): boolean =>
  Schema.decodeUnknownResult(CanonicalFormSchema)(form)._tag === 'Success'

describe('adaptFilloutSnapshot', () => {
  test('reads the real capture: choice options kept, each matrix row a question of its own', () => {
    const form = adaptFilloutSnapshot(snapshot(REAL, sample('submissions-empty.real.json')))
    expect(decodes(form)).toBe(true)
    expect(form.questions.find((one) => one.sourceId === '2vby')?.choices).toEqual([
      { sourceId: 'mpDr', label: 'Option 1' },
      { sourceId: '92YL', label: 'Option 2' },
    ])
    const rows = form.questions.filter((one) => one.title === 'Type your question here (2)')
    expect(rows.map((one) => one.sourceType)).toEqual([
      'MultiSelect',
      'MultipleChoice',
      'MultipleChoice',
      'MultipleChoice',
    ])
    expect(rows[1]?.choices).toBeUndefined()
  })

  test('says what the import cannot read: no page, no rule', () => {
    const form = adaptFilloutSnapshot(snapshot(SYNTHETIC))
    expect(form.pages).toEqual([])
    expect(form.rules).toEqual([])
    expect(form.notExposed?.[0]).toContain('conditional logic')
  })

  test('URL parameters are hidden fields, calculations variables, scheduling a question', () => {
    const form = adaptFilloutSnapshot(snapshot(SYNTHETIC, sample('submissions.synthetic.json')))
    expect(decodes(form)).toBe(true)
    expect(form.hiddenFields).toEqual(['utm_source', 'referrer'])
    expect(form.variables).toEqual([
      { name: 'Screening score', kind: 'number' },
      { name: 'Seniority band', kind: 'text' },
    ])
    expect(form.questions.find((one) => one.sourceId === 'interviewSlot')?.sourceType).toBe(
      'Scheduling'
    )
    const [first] = form.responses
    expect(first?.variables).toEqual({ 'Screening score': 18, 'Seniority band': 'Senior' })
    expect(first?.hidden).toEqual({ utm_source: 'newsletter', referrer: 'jobs-board' })
    expect(first?.answers['cvQ07']).toEqual([{ kind: 'attachment', filename: 'cv-alice.pdf' }])
    expect(typeof first?.answers['interviewSlot']).toBe('string')
  })
})

describe('isFilloutForm', () => {
  test('recognises Fillout metadata, and no other form builder', () => {
    expect(isFilloutForm(REAL)).toBe(true)
    expect(isFilloutForm(SYNTHETIC)).toBe(true)
    expect(isTypeformForm(REAL)).toBe(false)
    expect(isTallyForm(REAL)).toBe(false)
  })
})
