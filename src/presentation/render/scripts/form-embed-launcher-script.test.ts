/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { FORM_EMBED_LAUNCHER_SCRIPT } from './form-embed-launcher-script'

describe('FORM_EMBED_LAUNCHER_SCRIPT', () => {
  test('delegates the location and the microphone to the frame it opens', () => {
    expect(FORM_EMBED_LAUNCHER_SCRIPT).toContain(
      "frame.setAttribute('allow', 'geolocation; microphone')"
    )
  })
})
