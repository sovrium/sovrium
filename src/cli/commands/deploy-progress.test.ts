/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  attemptLines,
  describeDeploymentAttempt,
  describeDeploymentStatus,
  progressLines,
} from './deploy-progress'

describe('describeDeploymentStatus', () => {
  test('prints a known state in words and every other state as is', () => {
    expect(describeDeploymentStatus('waking-up')).toBe('waking up')
    expect(describeDeploymentStatus('validating')).toBe('validating')
    expect(describeDeploymentStatus('replaced')).toBe('replaced')
  })

  test('prints a state a newer cloud added exactly as written', () => {
    expect(describeDeploymentStatus('paused-for-review')).toBe('paused-for-review')
  })
})

describe('describeDeploymentAttempt', () => {
  test('names the attempt, how the previous one ended and why', () => {
    expect(describeDeploymentAttempt(2, { status: 'failed', error: 'timed out' })).toBe(
      'attempt 2, previous attempt failed: timed out'
    )
  })

  test('leaves out a reason the cloud did not give', () => {
    expect(describeDeploymentAttempt(3, { status: 'failed' })).toBe(
      'attempt 3, previous attempt failed'
    )
    expect(describeDeploymentAttempt(3, { status: 'failed', error: null })).toBe(
      'attempt 3, previous attempt failed'
    )
    expect(describeDeploymentAttempt(2, null)).toBe('attempt 2')
  })
})

describe('progressLines', () => {
  const printed = { status: 'applying', attempt: 1 }

  test('prints a changed state once', () => {
    expect(progressLines('44', printed, { status: 'applying', attempt: 1 })).toEqual([])
    expect(progressLines('44', printed, { status: 'waking-up', attempt: 1 })).toEqual([
      'Deployment 44: waking up',
    ])
  })

  test('prints a new attempt before its state, even when the state is unchanged', () => {
    const previous = { status: 'failed', error: 'timed out' }
    expect(progressLines('44', printed, { status: 'retrying', attempt: 2, previous })).toEqual([
      'Deployment 44: attempt 2, previous attempt failed: timed out',
      'Deployment 44: retrying',
    ])
    expect(progressLines('44', printed, { status: 'applying', attempt: 2, previous })).toEqual([
      'Deployment 44: attempt 2, previous attempt failed: timed out',
    ])
  })

  test('never announces a first attempt, nor an attempt already printed', () => {
    const first = { status: 'queued', attempt: undefined }
    expect(progressLines('44', first, { status: 'queued', attempt: 1 })).toEqual([])
    const second = { status: 'retrying', attempt: 2 }
    expect(progressLines('44', second, { status: 'retrying', attempt: 2 })).toEqual([])
    expect(progressLines('44', second, { status: 'retrying', attempt: null })).toEqual([])
  })
})

describe('attemptLines', () => {
  test('announces a later attempt not yet printed, and nothing else', () => {
    const previous = { status: 'failed', error: 'timed out' }
    expect(attemptLines('44', 1, { attempt: 2, previous })).toEqual([
      'Deployment 44: attempt 2, previous attempt failed: timed out',
    ])
    expect(attemptLines('44', undefined, { attempt: 2, previous })).toEqual([
      'Deployment 44: attempt 2, previous attempt failed: timed out',
    ])
    expect(attemptLines('44', 2, { attempt: 2, previous })).toEqual([])
    expect(attemptLines('44', undefined, { attempt: 1 })).toEqual([])
    expect(attemptLines('44', undefined, {})).toEqual([])
  })
})
