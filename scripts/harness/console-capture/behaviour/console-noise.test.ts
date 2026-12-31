/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isHarnessConsoleNoise } from './console-noise'

const BLOCKED =
  "Blocked script execution in 'about:srcdoc' because the document's frame is sandboxed and the 'allow-scripts' permission is not set."

describe('isHarnessConsoleNoise', () => {
  test('ignores the srcdoc refusal of the injected clock script', () => {
    expect(isHarnessConsoleNoise(BLOCKED)).toBe(true)
  })

  test('keeps every other error, a sandbox refusal elsewhere included', () => {
    expect(isHarnessConsoleNoise('Failed to load resource: 500')).toBe(false)
    expect(isHarnessConsoleNoise("Blocked script execution in 'https://x.test/'")).toBe(false)
  })
})
