/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isSigningPageName } from './signing-page-name-service'
import type { App } from '@/domain/models/app'

describe('isSigningPageName', () => {
  test('is the page a flow names as its surface, and no other', () => {
    const app = {
      name: 'hr',
      signatures: [{ name: 'contract', surface: { page: 'contract_signing' } }],
    } as unknown as App
    expect(isSigningPageName(app, 'contract_signing')).toBe(true)
    expect(isSigningPageName(app, 'home')).toBe(false)
  })

  test('is no page of an app with no flow', () => {
    expect(isSigningPageName({ name: 'hr' } as App, 'contract_signing')).toBe(false)
  })
})
