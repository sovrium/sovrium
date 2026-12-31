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
import { isFilloutForm } from './fillout-adapter-service'
import { adaptTallySnapshot, isTallyForm } from './tally-adapter-service'
import { isTypeformForm } from './typeform-adapter-service'

/** The pinned Tally captures. */
const SAMPLES = join(
  import.meta.dir,
  '../../../../../scripts/baselines/import-sources/tally/2026-10-19/samples'
)
const tallySample = (name: string): unknown =>
  JSON.parse(readFileSync(join(SAMPLES, name), 'utf-8')) as unknown

const SYNTHETIC = tallySample('form.synthetic.json')
const DRAFT = tallySample('form-draft.real.json')

const snapshot = (form: unknown, ...pages: unknown[]) =>
  new Map<string, unknown>([
    ['raw/form.json', form],
    ...pages.map(
      (page, index) => [`raw/responses/page-000${String(index + 1)}.json`, page] as const
    ),
  ])

const decodes = (form: unknown): boolean =>
  Schema.decodeUnknownResult(CanonicalFormSchema)(form)._tag === 'Success'

describe('adaptTallySnapshot', () => {
  test('reads the real draft capture into a form that decodes', () => {
    const form = adaptTallySnapshot(snapshot(DRAFT, tallySample('submissions-empty.real.json')))
    expect(decodes(form)).toBe(true)
    expect(form.questions.length).toBeGreaterThan(0)
    expect(form.responses).toEqual([])
  })

  test('a title block labels its input, the options of a choice are one question', () => {
    const form = adaptTallySnapshot(snapshot(SYNTHETIC))
    expect(form.questions.map((one) => [one.title, one.sourceType])).toEqual([
      ['Your name', 'INPUT_TEXT'],
      ['Email', 'INPUT_EMAIL'],
      ['Which session will you attend?', 'MULTIPLE_CHOICE'],
      ['How many guests are you bringing?', 'INPUT_NUMBER'],
      ['Upload your workshop slides', 'FILE_UPLOAD'],
    ])
    expect(form.questions[2]?.choices?.map((one) => one.label)).toEqual([
      'Workshop',
      'Talk',
      'Both',
    ])
    expect(form.questions[0]?.required).toBe(true)
  })

  test('page breaks cut the form into pages; hidden and calculated fields are declared', () => {
    const form = adaptTallySnapshot(snapshot(SYNTHETIC))
    expect(form.pages.map((page) => page.questions.length)).toEqual([3, 1, 1])
    expect(form.hiddenFields).toEqual(['utm_source', 'ref'])
    expect(form.variables).toEqual([{ name: 'price', initial: 0, kind: 'number' }])
  })

  test('the submissions are responses, a choice read as its label', () => {
    const form = adaptTallySnapshot(snapshot(SYNTHETIC, tallySample('submissions.synthetic.json')))
    expect(decodes(form)).toBe(true)
    expect(
      form.responses.map((one) => one.answers['00000000-0000-4000-8000-000000000007'])
    ).toEqual(['Workshop', 'Talk', 'Both'])
    expect(form.responses[0]?.hidden).toEqual({ utm_source: 'newsletter' })
    expect(form.responses[0]?.variables).toEqual({ price: 20 })
  })
})

describe('isTallyForm', () => {
  test('recognises a Tally form, and no other form builder', () => {
    expect(isTallyForm(SYNTHETIC)).toBe(true)
    expect(isTallyForm(DRAFT)).toBe(true)
    expect(isTypeformForm(SYNTHETIC)).toBe(false)
    expect(isFilloutForm(SYNTHETIC)).toBe(false)
  })
})
