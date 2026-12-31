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
import { adaptGoogleFormsSnapshot } from './google-forms-adapter-service'

/** The pinned Google Forms samples. */
const SAMPLES = join(
  import.meta.dir,
  '../../../../../scripts/baselines/import-sources/google-forms/v1-2026-10-19/samples'
)
const sample = (name: string): unknown =>
  JSON.parse(readFileSync(join(SAMPLES, name), 'utf-8')) as unknown

const FORM = adaptGoogleFormsSnapshot(
  new Map<string, unknown>([
    ['raw/form.json', sample('form.synthetic.json')],
    ['raw/responses/page-0001.json', sample('responses-list.synthetic.json')],
  ])
)

describe('adaptGoogleFormsSnapshot', () => {
  test('reads the form into one that decodes, one page per section', () => {
    expect(Schema.decodeResult(CanonicalFormSchema)(FORM)._tag).toBe('Success')
    expect(FORM.pages.map((page) => page.title)).toEqual([
      undefined,
      'Beginner track',
      'Advanced track',
      'Logistics',
    ])
  })

  test('types each question by its kind, a grid one question per row', () => {
    const types = new Map(FORM.questions.map((question) => [question.title, question.sourceType]))
    expect(types.get('What do you hope to learn?')).toBe('textQuestion.paragraph')
    expect(types.get('Preferred date')).toBe('dateQuestion.time')
    expect(types.get('Rate each session - Morning')).toBe('rowQuestion')
    expect(types.get('Email')).toBe('respondentEmail')
  })

  test('each option that goes to a section is a branch, and ending the form one to the end', () => {
    const branches = FORM.rules.filter((rule) => rule.kind === 'branch')
    expect(branches.map((rule) => rule.target)).toEqual(['1a2b3c10', '1a2b3c20', 'end'])
    expect(branches.every((rule) => rule.source === '4e5f6a02')).toBe(true)
  })

  test('reports the unreadable section jumps, the quiz grading and the Drive files', () => {
    expect(FORM.rules.at(-1)?.reason).toContain('section')
    expect(FORM.notExposed?.some((note) => note.includes('grading'))).toBe(true)
    expect(FORM.notExposed?.some((note) => note.includes('Drive'))).toBe(true)
  })

  test('maps the forward branches onto the first step, never onto a field', () => {
    const plan = planForms([FORM], { into: EMPTY_APP, maxFormId: 0 })
    const form = plan.forms[0] ?? {}
    const steps = form['steps'] as readonly Record<string, unknown>[]
    expect(steps).toHaveLength(4)
    expect(steps[0]?.['goToWhen']).toEqual([
      { when: { field: 'which_track', operator: 'eq', value: 'Beginner' }, goTo: 'step-2' },
      { when: { field: 'which_track', operator: 'eq', value: 'Advanced' }, goTo: 'step-3' },
    ])
    const fields = form['fields'] as readonly Record<string, unknown>[]
    expect(fields.some((field) => 'visibleWhen' in field)).toBe(false)
    expect(plan.todo.map((item) => item.reason)).toEqual([
      expect.stringContaining('after this section'),
      expect.stringContaining('ends the form early'),
    ])
  })
})
