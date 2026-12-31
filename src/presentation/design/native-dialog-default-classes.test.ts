/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { computeDialogOverlayClasses } from './dialog-default-classes'
import { computeNativeDialogOverlayClasses } from './native-dialog-default-classes'

describe('computeNativeDialogOverlayClasses', () => {
  test('is the overlay of every other dialog, short of its motion', () => {
    const still = computeDialogOverlayClasses()
      .split(' ')
      .filter((name) => !/^(?:data-|motion-|duration-)/.test(name))
    expect(computeNativeDialogOverlayClasses().split(' ')).toEqual(still)
  })
})
