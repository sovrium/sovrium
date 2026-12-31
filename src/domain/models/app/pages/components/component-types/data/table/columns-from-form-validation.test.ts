/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormColumnSources } from './columns-from-form-validation'

const appWith = (columnsFrom: unknown) => ({
  forms: [{ name: 'contact' }],
  pages: [{ components: [{ type: 'table', columnsFrom }] }],
})

describe('validateFormColumnSources', () => {
  test('a declared form passes', () => {
    expect(validateFormColumnSources(appWith({ form: 'contact' }))).toEqual([])
  })

  test('an undeclared literal form is refused, naming it', () => {
    const [message] = validateFormColumnSources(appWith({ form: 'newsletter-signup' }))
    expect(message).toContain('newsletter-signup')
    expect(message).toContain('pages[0].components[0]')
  })

  test('a route reference and the table source are not judged here', () => {
    expect(validateFormColumnSources(appWith({ form: '$param.form' }))).toEqual([])
    expect(validateFormColumnSources(appWith('table'))).toEqual([])
  })

  test('a non-object config yields nothing', () => {
    expect(validateFormColumnSources(undefined)).toEqual([])
  })
})
