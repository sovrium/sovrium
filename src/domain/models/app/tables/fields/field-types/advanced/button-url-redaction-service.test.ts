/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buttonUrlForReader, withoutHiddenUrlTokens } from './button-url-redaction-service'

const hidden = (field: string) => field === 'secret'

describe('withoutHiddenUrlTokens', () => {
  test('removes a hidden token and keeps the others', () => {
    expect(withoutHiddenUrlTokens('/c/$record.id?s=$record.secret', hidden)).toBe(
      '/c/$record.id?s='
    )
  })

  test('keeps a fallback chain chaining around a removed member', () => {
    expect(withoutHiddenUrlTokens('$record.secret|$record.slug', hidden)).toBe('$record.slug')
    expect(withoutHiddenUrlTokens('$record.a|$record.secret|$record.b', hidden)).toBe(
      '$record.a|$record.b'
    )
  })

  test('leaves no dangling `|` when the last member of a chain is hidden', () => {
    expect(withoutHiddenUrlTokens('/r/$record.a|$record.secret', hidden)).toBe('/r/$record.a')
  })

  test('removes a url that is only a hidden token to nothing', () => {
    expect(withoutHiddenUrlTokens('$record.secret', hidden)).toBe('')
  })

  test('leaves an escaped token as written', () => {
    expect(withoutHiddenUrlTokens('/r/\\$record.secret', hidden)).toBe('/r/\\$record.secret')
  })

  test('returns a template naming no hidden field unchanged', () => {
    expect(withoutHiddenUrlTokens('/c/$record.id', hidden)).toBe('/c/$record.id')
  })
})

describe('buttonUrlForReader', () => {
  test('keeps a url with something left to open', () => {
    expect(buttonUrlForReader('/c/$record.id?s=$record.secret', hidden)).toBe('/c/$record.id?s=')
  })

  test('answers no button for a url naming only hidden fields', () => {
    expect(buttonUrlForReader('$record.secret', hidden)).toBeUndefined()
  })
})
