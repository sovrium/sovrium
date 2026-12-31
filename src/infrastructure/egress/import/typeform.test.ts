/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseTypeformSource, refuseTypeformSource, typeformTarget } from './typeform'

describe('the Typeform source', () => {
  test('reads a form id, or a data-centre host and a form id', () => {
    expect(parseTypeformSource('lT9Z2j')).toEqual({ host: 'api.typeform.com', formId: 'lT9Z2j' })
    expect(parseTypeformSource('api.eu.typeform.com/lT9Z2j')).toEqual({
      host: 'api.eu.typeform.com',
      formId: 'lT9Z2j',
    })
  })

  test('refuses any other host, so the token only ever goes to Typeform', () => {
    expect(parseTypeformSource('evil.test/lT9Z2j')).toBeUndefined()
    expect(parseTypeformSource('lT9Z2j/../x')).toBeUndefined()
    expect(refuseTypeformSource('evil.test/x')).toContain('typeform:<formId>')
    expect(refuseTypeformSource('lT9Z2j')).toBeUndefined()
  })

  test('sends the token as a Bearer header to the account’s host', () => {
    const target = typeformTarget('tok', 'api.typeform.eu/abc')
    expect(target.realBaseUrl).toBe('https://api.typeform.eu')
    expect(target.headers).toEqual({ authorization: 'Bearer tok' })
  })
})
