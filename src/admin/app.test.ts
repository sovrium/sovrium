/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import app from './app'

describe('the operator console app', () => {
  // ADR-045 D12.2: the console wears the host's whole `design`, sizes included,
  // like every page the instance serves. A `design` here, of any family, would
  // be a second default competing with the host's.
  test('declares no design, so the host design reaches it whole', () => {
    expect((app as { readonly design?: unknown }).design).toBeUndefined()
  })
})
