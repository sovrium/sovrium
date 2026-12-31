/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { googleFormsTarget, refuseGoogleFormsSource } from './google-forms'

describe('the Google Forms source', () => {
  test('reads a form id, and reaches the Forms API with a bearer token', () => {
    expect(refuseGoogleFormsSource('1FAIpQLSe_x-0')).toBeUndefined()
    expect(googleFormsTarget('ya29.t')).toMatchObject({
      tool: 'google-forms',
      realBaseUrl: 'https://forms.googleapis.com',
      headers: { authorization: 'Bearer ya29.t' },
    })
  })

  test('refuses anything that is not a form id', () => {
    expect(refuseGoogleFormsSource('a/b')).toContain('gforms:<formId>')
  })
})
