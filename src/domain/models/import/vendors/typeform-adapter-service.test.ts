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
import { isTallyForm } from './tally-adapter-service'
import { adaptTypeformSnapshot, isTypeformForm } from './typeform-adapter-service'

/** The pinned Typeform captures, and the payloads written here to its documented shapes. */
const SAMPLES = join(
  import.meta.dir,
  '../../../../../scripts/baselines/import-sources/typeform/2026-10-19/samples'
)
const sample = (name: string): unknown =>
  JSON.parse(readFileSync(join(SAMPLES, name), 'utf-8')) as unknown

const SYNTHETIC = sample('form.synthetic.json')
const REAL = sample('form.real.json')
const RESPONSES = sample('responses.synthetic.json')

const snapshot = (form: unknown, ...pages: unknown[]) =>
  new Map<string, unknown>([
    ['raw/form.json', form],
    ...pages.map(
      (page, index) => [`raw/responses/page-000${String(index + 1)}.json`, page] as const
    ),
  ])

const decodes = (form: unknown): boolean =>
  Schema.decodeUnknownResult(CanonicalFormSchema)(form)._tag === 'Success'

describe('adaptTypeformSnapshot', () => {
  test('reads the real capture into a form that decodes, every rule a jump or a score step', () => {
    const form = adaptTypeformSnapshot(snapshot(REAL, sample('responses-empty.real.json')))
    expect(decodes(form)).toBe(true)
    expect(form.title).toBe('sovrium-fixture-intake')
    expect(form.responses).toEqual([])
    expect(form.rules.map((rule) => rule.kind)).toEqual(
      expect.arrayContaining(['jump', 'calculate'])
    )
    expect(form.thankYou?.title).toContain('Thanks for completing this typeform')
  })

  test('a group is a page of its own, and the questions around it pages too', () => {
    const form = adaptTypeformSnapshot(snapshot(SYNTHETIC))
    expect(form.pages.map((page) => page.title)).toEqual([undefined, 'About your city', undefined])
    expect(form.pages[1]?.questions).toEqual(['DlXFaesGBpoF', 'WOTdC00F8A3h', 'NRsxU591jIW9'])
    expect(form.questions.find((one) => one.sourceType === 'group')).toBeUndefined()
  })

  test('a jump is evaluated after its field, its choice compared by label', () => {
    const form = adaptTypeformSnapshot(snapshot(SYNTHETIC))
    const city = form.rules.find((rule) => rule.kind === 'jump' && rule.source === 'k6TP9oLGgHjl')
    expect(city?.target).toBe('RUqkXSeXBXSd')
    expect(JSON.stringify(city?.when)).toContain('"right":"Tokyo"')
  })

  test('the default thank-you screen is the end; another one is named', () => {
    const form = adaptTypeformSnapshot(snapshot(SYNTHETIC))
    const targets = form.rules.flatMap((rule) => (rule.kind === 'jump' ? [rule.target] : []))
    expect(targets).toContain('end:thankyou_stayers')
    expect(form.thankYou?.title).toBe('Thanks for completing this typeform')
  })

  test('a score step keeps its constant, its condition and the source rule', () => {
    const form = adaptTypeformSnapshot(snapshot(SYNTHETIC))
    const steps = form.rules.filter((rule) => rule.kind === 'calculate')
    expect(steps.map((rule) => rule.operation)).toEqual([
      { operator: 'add', operand: { constant: 5 } },
      { operator: 'add', operand: { constant: 2 } },
    ])
    expect(JSON.stringify(steps[0]?.raw)).toContain('"score"')
    expect(form.variables).toEqual([
      { name: 'score', initial: 0, kind: 'number' },
      { name: 'price', initial: 0, kind: 'number' },
    ])
  })

  test('the responses are read oldest first, keyed on their token', () => {
    const form = adaptTypeformSnapshot(snapshot(SYNTHETIC, RESPONSES))
    expect(decodes(form)).toBe(true)
    expect(form.responses).toHaveLength(4)
    expect(form.responses.map((one) => one.submittedAt)).toEqual(
      [...form.responses.map((one) => one.submittedAt)].toSorted()
    )
    expect(form.responses.every((one) => one.sourceId.startsWith('test'))).toBe(true)
  })

  test('an answer to a question the form no longer has keeps a retired question', () => {
    const form = adaptTypeformSnapshot(snapshot(SYNTHETIC, RESPONSES))
    const retired = form.questions.filter((one) => one.retired === true)
    expect(retired.map((one) => one.sourceId)).toEqual(
      expect.arrayContaining(['Q7M2XAwY04dW', 'Fep7sEoBsnvC', 'BFcpoPU5yJPM'])
    )
    const sarah = form.responses.find((one) => one.answers['JwWggjAKtOkA'] === 'Sarah')
    expect(sarah?.answers['DlXFaesGBpoF']).toContain('rural area')
    expect(sarah?.answers['Fep7sEoBsnvC']).toContain('magazine article')
  })

  test('a file answer is the file the fetch downloaded, when it kept one', () => {
    const url =
      'https://api.typeform.com/forms/lT9Z2j/responses/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/fields/X4BgU2f1K6tG/files/0f1e2d3c4b5a-street-corner.jpg'
    const asset = `assets/${'a'.repeat(64)}.jpg`
    const files = snapshot(SYNTHETIC, RESPONSES)
    const indexed = new Map([
      ...files,
      ['raw/sovrium-attachments.json', [{ source: url, filename: 'photo.jpg', asset }]],
    ])
    const form = adaptTypeformSnapshot(indexed)
    const answer = form.responses.flatMap((one) => one.answers['X4BgU2f1K6tG'] ?? [])
    expect(answer).toEqual([{ kind: 'attachment', filename: 'photo.jpg', asset }])
  })
})

describe('isTypeformForm', () => {
  test('recognises a Typeform definition, and no other form builder', () => {
    expect(isTypeformForm(SYNTHETIC)).toBe(true)
    expect(isTypeformForm(REAL)).toBe(true)
    expect(isTallyForm(SYNTHETIC)).toBe(false)
    expect(isFilloutForm(SYNTHETIC)).toBe(false)
    expect(isTypeformForm(RESPONSES)).toBe(false)
  })
})
