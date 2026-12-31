/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { declaredServicesOf, readableName } from './env-declared'

describe('declaredServicesOf', () => {
  test('lists each declared name with its description, else its name made readable, in order', () => {
    const services = declaredServicesOf({
      env: [
        { key: 'BREVO_API_KEY', description: 'Sends the invoice reminders' },
        { key: 'HELLOASSO_CLIENT_ID' },
        { key: 'BASE_URL' },
        { key: 'RETURN_URL', default: 'https://atelier.example/merci' },
      ],
    })
    expect(services).toEqual([
      { name: 'BREVO_API_KEY', service: 'Sends the invoice reminders' },
      { name: 'HELLOASSO_CLIENT_ID', service: 'Helloasso client id' },
      { name: 'RETURN_URL', service: 'Return url' },
    ])
    expect(JSON.stringify(services)).not.toContain('merci')
  })

  test('answers nothing for a config that declares no variable', () => {
    expect(declaredServicesOf({ name: 'atelier' })).toEqual([])
  })
})

describe('readableName', () => {
  test('turns underscores into spaces, lower case, the first letter capital', () => {
    expect(readableName('ANALYTICS__SITE_ID')).toBe('Analytics site id')
  })
})
