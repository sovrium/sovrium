/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  RESUME_STEP_KEY,
  splitResumeStep,
  validResumeStep,
  withResumeStep,
} from './form-resume-step-service'

const steps = {
  layout: 'multi-step',
  steps: [{ id: 'organisation' }, { id: 'project' }],
  fields: [{}, {}, {}],
}
const oneQuestion = { layout: 'one-question', fields: [{}, {}, {}] }

describe('validResumeStep', () => {
  test('a multi-step form keeps a declared step id only', () => {
    expect(validResumeStep(steps, 'project')).toBe('project')
    expect(validResumeStep(steps, 'elsewhere')).toBeUndefined()
    expect(validResumeStep(steps, 3)).toBeUndefined()
  })

  test('a one-question form keeps the index of one of its questions', () => {
    expect(validResumeStep(oneQuestion, '1')).toBe('1')
    expect(validResumeStep(oneQuestion, '3')).toBeUndefined()
    expect(validResumeStep(oneQuestion, '-1')).toBeUndefined()
  })

  test('a single-page form keeps no step', () => {
    expect(validResumeStep({ fields: [{}] }, '0')).toBeUndefined()
  })
})

describe('withResumeStep / splitResumeStep', () => {
  test('a step rides beside the answers and comes back apart from them', () => {
    const data = withResumeStep({ organisation: 'Les Ruches' }, 'project')
    expect(data[RESUME_STEP_KEY]).toBe('project')
    expect(splitResumeStep(data)).toEqual({
      answers: { organisation: 'Les Ruches' },
      step: 'project',
    })
  })

  test('no step, no key', () => {
    expect(withResumeStep({ a: 1 }, undefined)).toEqual({ a: 1 })
    expect(splitResumeStep({ a: 1 })).toEqual({ answers: { a: 1 } })
  })
})
