/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { FORM_RUNTIME_AUDIO_RECORDER_SCRIPT } from './form-runtime-audio-recorder'

describe('FORM_RUNTIME_AUDIO_RECORDER_SCRIPT', () => {
  // The fragment ships as a string inside the form runtime IIFE, so neither
  // tsc nor ESLint ever parses it; a syntax slip would only surface as a dead
  // form in a browser. Compiling it (without running it) catches that here.
  test('is syntactically valid JavaScript', () => {
    expect(() => new Function(FORM_RUNTIME_AUDIO_RECORDER_SCRIPT)).not.toThrow()
  })
})
