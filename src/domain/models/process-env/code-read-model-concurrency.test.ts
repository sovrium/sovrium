/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  parseCodeReadModelConcurrency,
  resolveCodeReadModelSlots,
  SOVRIUM_CODE_READ_MODEL_CONCURRENCY_VAR as VAR,
} from './code-read-model-concurrency'

describe('SOVRIUM_CODE_READ_MODEL_CONCURRENCY', () => {
  test('defaults to the CPU cores, never fewer than 2', () => {
    expect(resolveCodeReadModelSlots({}, 8)).toBe(8)
    expect(resolveCodeReadModelSlots({}, 1)).toBe(2)
    expect(resolveCodeReadModelSlots({ [VAR]: '  ' }, 4)).toBe(4)
  })

  test('takes a whole number from 1, even below the default', () => {
    expect(parseCodeReadModelConcurrency({ [VAR]: '1' })).toBe(1)
    expect(resolveCodeReadModelSlots({ [VAR]: '1' }, 8)).toBe(1)
    expect(resolveCodeReadModelSlots({ [VAR]: '12' }, 2)).toBe(12)
    expect(parseCodeReadModelConcurrency({})).toBeUndefined()
  })

  test('refuses the boot on anything else, naming the variable and the value', () => {
    for (const raw of ['0', '-3', '2.5', 'many', '5000']) {
      expect(() => parseCodeReadModelConcurrency({ [VAR]: raw })).toThrow(
        `${VAR} must be a whole number between 1 and 1024; "${raw}" is not one.`
      )
    }
  })
})
