/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { stepMetadataOf, withMetadataOf, withStepMetadata } from './step-metadata'

describe('stepMetadataOf', () => {
  test('a completed step reads completed, with no error', () => {
    expect(stepMetadataOf({ status: 'success', durationMs: 12 })).toEqual({
      durationMs: 12,
      status: 'completed',
    })
  })

  test('a failed step reads failed, with the recorded error text', () => {
    expect(stepMetadataOf({ status: 'failure', error: 'boom', durationMs: 3 })).toEqual({
      durationMs: 3,
      status: 'failed',
      error: { message: 'boom' },
    })
  })

  test('an untimed step, or one that neither completed nor failed, has none', () => {
    expect(stepMetadataOf({ status: 'success' })).toBeUndefined()
    expect(stepMetadataOf({ status: 'filtered', durationMs: 1 })).toBeUndefined()
  })
})

describe('withMetadataOf', () => {
  test('an unnamed step adds nothing', () => {
    expect(withMetadataOf({}, '', { status: 'success', durationMs: 1 })).toEqual({})
  })
})

describe('withStepMetadata', () => {
  test('the output wins on a shared key, and metadata fills the rest', () => {
    const view = withStepMetadata(
      { ship: { status: 'shipped' } },
      { ship: { durationMs: 7, status: 'completed' } }
    )
    expect(view['ship']).toEqual({
      status: 'shipped',
      durationMs: 7,
      result: { status: 'shipped' },
    })
  })

  test('a failed step with no output gets an entry of its own', () => {
    const view = withStepMetadata(
      {},
      { charge: { durationMs: 2, status: 'failed', error: { message: 'quota' } } }
    )
    expect(view['charge']).toEqual({ durationMs: 2, status: 'failed', error: { message: 'quota' } })
    expect(view['charge']?.['result']).toBeUndefined()
  })

  test('the result alias is the output alone, metadata excluded', () => {
    const view = withStepMetadata(
      { fetch: { rows: 3 } },
      { fetch: { durationMs: 4, status: 'completed' } }
    )
    expect(view['fetch']?.['result']).toEqual({ rows: 3 })
  })

  test('no metadata leaves the outputs as they are', () => {
    const outputs = { a: { x: 1 } }
    expect(withStepMetadata(outputs, undefined)).toBe(outputs)
    expect(withStepMetadata(outputs, {})).toBe(outputs)
  })
})
