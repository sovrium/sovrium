/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { lastOutputAttemptErrors, outputWithAttemptErrors } from './client-error'

const shown = ['Resource not found', null]
const attempts = [
  { attemptNumber: 1, error: 'taken' },
  { attemptNumber: 2, error: 'offline' },
]

describe('outputWithAttemptErrors', () => {
  test('replaces only the errors it is given, by position', () => {
    expect(outputWithAttemptErrors({ record: 1, attempts }, shown)).toEqual({
      record: 1,
      attempts: [{ attemptNumber: 1, error: 'Resource not found' }, attempts[1]],
    })
  })

  test('leaves an output without attempts, or without shown errors, as it is', () => {
    expect(outputWithAttemptErrors({ record: 1 }, shown)).toEqual({ record: 1 })
    expect(outputWithAttemptErrors(null, shown)).toBeNull()
    expect(outputWithAttemptErrors({ attempts }, undefined)).toEqual({ attempts })
  })
})

describe('lastOutputAttemptErrors', () => {
  const steps = [{ name: 'rebadge', attemptClientErrors: shown }, { name: 'after' }]

  test('answers those of the step whose attempts the output lists', () => {
    const final = { steps, actions: { rebadge: { attempts } }, lastOutput: { attempts, ok: true } }
    expect(lastOutputAttemptErrors(final)).toEqual({ attemptClientErrors: shown })
  })

  test('answers none when a later step wrote a list of its own', () => {
    const own = [{ error: 'busy' }]
    const actions = { rebadge: { attempts }, after: { attempts: own } }
    expect(lastOutputAttemptErrors({ steps, actions, lastOutput: { attempts: own } })).toEqual({})
  })
})
