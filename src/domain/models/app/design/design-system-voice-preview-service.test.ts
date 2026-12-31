/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import { voicePreviewOf } from './design-system-voice-preview-service'

const appOf = (design?: unknown) =>
  Schema.decodeSync(AppSchema)({ name: 'harbour-ops', ...(design ? { design } : {}) })

describe('voicePreviewOf', () => {
  test('an app with no voice is undeclared and quotes nothing', () => {
    expect(voicePreviewOf(appOf())).toEqual({ state: 'undeclared' })
  })

  test('the first prefer line wins over the first personality trait', () => {
    const app = appOf({ voice: { personality: ['Calm'], prefer: ['Say what happened.', 'Later'] } })
    expect(voicePreviewOf(app)).toEqual({ state: 'declared', line: 'Say what happened.' })
  })

  test('without a prefer line the first personality trait is quoted verbatim', () => {
    expect(voicePreviewOf(appOf({ voice: { personality: ['Calm', 'Plain'] } }))).toEqual({
      state: 'declared',
      line: 'Calm',
    })
  })
})
