/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isProductionCredential } from './preview'

describe('isProductionCredential', () => {
  test('reads the database address and every secret, token, key and password as one', () => {
    for (const name of [
      'DATABASE_URL',
      'STRIPE_SECRET',
      'GITHUB_TOKEN',
      'BREVO_API_KEY',
      'SMTP_PASSWORD',
    ]) {
      expect(isProductionCredential(name)).toBe(true)
    }
  })

  test('leaves a plain identifier or setting alone', () => {
    for (const name of ['HELLOASSO_CLIENT_ID', 'BASE_URL', 'KEYCLOAK_REALM', 'PORT']) {
      expect(isProductionCredential(name)).toBe(false)
    }
  })
})
