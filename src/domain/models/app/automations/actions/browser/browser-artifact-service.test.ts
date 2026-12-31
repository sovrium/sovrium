/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  browserArtifactKey,
  isBrowserArtifactKey,
  runIdOfArtifactKey,
} from './browser-artifact-service'

describe('browserArtifactKey', () => {
  test('names the run, the order and the picture', () => {
    expect(browserArtifactKey('run-1', 3, 'payment form')).toBe(
      'browser-runs/run-1/03-payment-form.png'
    )
    expect(browserArtifactKey('run-1', 12, '..')).toBe('browser-runs/run-1/12-screenshot.png')
  })
})

describe('runIdOfArtifactKey', () => {
  test('reads the run back', () => {
    expect(runIdOfArtifactKey('browser-runs/run-1/03-x.png')).toBe('run-1')
  })

  test('ignores keys outside the prefix', () => {
    expect(runIdOfArtifactKey('uploads/a.png')).toBeUndefined()
    expect(runIdOfArtifactKey('browser-runs/')).toBeUndefined()
  })
})

describe('isBrowserArtifactKey', () => {
  test('knows the key of a screenshot a run took', () => {
    expect(isBrowserArtifactKey(browserArtifactKey('run-1', 3, 'Payment form'))).toBe(true)
    expect(isBrowserArtifactKey(browserArtifactKey('run-1', 112, '..'))).toBe(true)
  })

  test('tells it from a file an app stored in the same folder', () => {
    for (const key of [
      'browser-runs/plan.pdf',
      'browser-runs/run-1/notes.png',
      'shots/r/01-a.png',
    ]) {
      expect(isBrowserArtifactKey(key)).toBe(false)
    }
  })
})
