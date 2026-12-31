/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { attemptsOfSteps, stepsWithClientErrors } from './run-client-error'

const TAKEN = 'Failed to update record 101 in employees'
const step = (error: string | null, errors: readonly (string | undefined)[]) => ({
  error,
  output: { attempts: errors.map((each) => (each === undefined ? {} : { error: each })) },
})
const attemptErrors = (steps: Parameters<typeof attemptsOfSteps>[0]) =>
  attemptsOfSteps(steps).map((attempt) => attempt['error'])

describe('stepsWithClientErrors', () => {
  test('shows a refused attempt of a step that then completed, whose own error stays empty', () => {
    const seen = stepsWithClientErrors(
      [step(null, [TAKEN, undefined])],
      [{ clientError: null, nested: { attemptClientErrors: ['Resource not found', null] } }]
    )
    expect(attemptErrors(seen)).toEqual(['Resource not found', undefined])
    expect(seen[0]?.error).toBeNull()
  })

  test('keeps the own error of an attempt that failed for another reason before a refusal', () => {
    const seen = stepsWithClientErrors(
      [step(TAKEN, ['badge printer offline', TAKEN])],
      [
        {
          clientError: 'Resource not found',
          nested: { attemptClientErrors: [null, 'Resource not found'] },
        },
      ]
    )
    expect(attemptErrors(seen)).toEqual(['badge printer offline', 'Resource not found'])
    expect(seen[0]?.error).toBe('Resource not found')
  })

  test('reads each attempt of a row that kept only the step error as the step', () => {
    const seen = stepsWithClientErrors(
      [step(TAKEN, [TAKEN, TAKEN])],
      [{ clientError: 'Resource not found', nested: null }]
    )
    expect(attemptErrors(seen)).toEqual(['Resource not found', 'Resource not found'])
  })

  test('leaves a step nothing was refused in as it is', () => {
    const steps = [step('offline', ['offline', 'offline'])]
    expect(stepsWithClientErrors(steps, [{ clientError: null, nested: null }])).toEqual(steps)
  })
})
